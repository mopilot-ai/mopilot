// The fake ACP agent holds a session/new on request, so a spec can act while a switch's new session is still starting; its sessions answer their config at their own values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const AGENT = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const MODE = { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [] };

test('"<log>.hold-new" holds one session/new until "<log>.release"; a loaded session starts from the profile again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-acp-held-'));
  const log = path.join(dir, 'acp.jsonl');
  fs.writeFileSync(`${log}.hold-new`, '');
  const child = spawn(process.execPath, [AGENT], {
    env: {
      ...process.env,
      FAKE_ACP_LOG: log,
      FAKE_ACP_STATE: path.join(dir, 'state'),
      FAKE_ACP_PROFILE: JSON.stringify({ loadSession: true, configOptions: [MODE] }),
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const replies = new Map<number, (result: any) => void>();
  readline.createInterface({ input: child.stdout! }).on('line', (line) => {
    const message = JSON.parse(line);
    replies.get(message.id)?.(message.result);
  });
  let id = 0;
  const ask = (method: string, params: object) => {
    const mine = ++id;
    const reply = new Promise<any>((resolve) => replies.set(mine, resolve));
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
    return reply;
  };
  await ask('initialize', { protocolVersion: 1 });
  let answered = false;
  const pending = ask('session/new', { cwd: dir, mcpServers: [] }).then((result) => ((answered = true), result));
  // a request made after it is answered while it waits: the hold is that one session/new, not the agent
  for (let tries = 0; fs.existsSync(`${log}.hold-new`); tries++) {
    assert.ok(tries < 2000, 'the agent took the hold');
    await new Promise((r) => setTimeout(r, 10));
  }
  const second = await ask('session/new', { cwd: dir, mcpServers: [] });
  assert.ok(second.sessionId);
  assert.equal(answered, false);
  fs.writeFileSync(`${log}.release`, '');
  const created = await pending;
  assert.equal(created.configOptions[0].currentValue, 'default');
  await ask('session/set_config_option', { sessionId: created.sessionId, configId: 'mode', value: 'plan' });
  const loaded = await ask('session/load', { sessionId: created.sessionId, cwd: dir, mcpServers: [] });
  assert.equal(loaded.configOptions[0].currentValue, 'default', 'a loaded session starts from the profile again');
});
