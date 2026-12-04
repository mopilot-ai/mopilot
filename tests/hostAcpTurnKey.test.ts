// A machine's Host names every ACP turn's message by the client's own key, through every way the chat's mode changes (`chat.permit` with Plan or an anchor, `chat.setConfigOption`): the key is how a client knows the row it already drew, so a turn without it shows the message twice.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpRuntime } from '../host/src/acp.mjs';
import { createHostSessions } from '../host/src/sessions.mjs';
import { createPaths } from '../host/src/paths.mjs';
import { readJsonLineLog } from '../scripts/fixture-json-log.mjs';
import { waitFor } from './support/waitFor.ts';

const AGENT = path.join(import.meta.dirname, 'fixtures/fake-acp-agent.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-acp-key-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

const VALUES = ['build', 'plan', 'mopilot-ask', 'mopilot-full'];
// opencode's shape: its modes are the values of its `mode` setting
const PROFILE = {
  configOptions: [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: VALUES.map((value) => ({ value, name: value })),
    },
  ],
};

test('every turn of an ACP chat carries the sender’s key, before and after each kind of mode change', async () => {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const log = path.join(dir, 'agent.jsonl');
  const shim = path.join(dir, 'opencode');
  fs.writeFileSync(shim, ['#!/bin/sh', 'exec "$NODE_BIN" "$FAKE_AGENT" "$@"', ''].join('\n'));
  fs.chmodSync(shim, 0o755);
  const env = {
    SAGE_ACP_BINS: JSON.stringify({ opencode: shim }),
    NODE_BIN: process.execPath,
    FAKE_AGENT: AGENT,
    FAKE_ACP_LOG: log,
    FAKE_ACP_PROFILE: JSON.stringify(PROFILE),
    FAKE_ACP_STATE: path.join(dir, 's'),
  };
  const paths = createPaths({ dataDir: dir, env: {} });
  const runtime = createAcpRuntime({ paths, env });
  const sessions = createHostSessions({ paths, env, runtime });
  const chatId = 'acp:opencode:00000000-0000-4000-8000-000000000001';
  const started: any[] = [];
  let ended = 0;
  sessions.events.on('event', (e: any) => {
    if (e.kind === 'turnStart') started.push(e);
    if (e.kind === 'turnEnd') ended++;
  });
  const chat = sessions.chatRuntime;
  const send = async (key: string) => {
    const before = ended;
    await chat.send({ key: chatId, text: key, clientId: key, cwd: dir, human: true });
    await waitFor(() => ended > before, `the turn of ${key} to end`);
  };
  try {
    await send('key-first-0001');
    // the agent's own mode, set as the Mac's Mode group sets it
    await chat.setAcpConfig!({ chatId, configId: 'mode', value: 'build' });
    await send('key-own-mode-0002');
    // Plan that is a value of the setting
    await chat.setAcpConfig!({ chatId, configId: 'mode', value: 'plan' });
    await send('key-plan-0003');
    await chat.setAcpConfig!({ chatId, configId: 'mode', value: 'build' });
    await send('key-after-plan-0004');
    // a permission anchor, as a message with a pick sends it
    await chat.setMode({ chatId, value: 'read-only' });
    await send('key-anchor-0005');
    await chat.setMode({ chatId, value: 'default' });
    await send('key-back-0006');
    const keys = ['key-first-0001', 'key-own-mode-0002', 'key-plan-0003', 'key-after-plan-0004', 'key-anchor-0005', 'key-back-0006'];
    assert.deepEqual(
      started.map((e) => [e.user?.clientId, e.user?.messageKey]),
      keys.map((k) => [k, k]),
    );
    const methods = readJsonLineLog(log).map((l: any) => l.msg?.method);
    assert.equal(methods.filter((m: string) => m === 'session/prompt').length, keys.length, 'the real agent was prompted each time');
    assert.ok(methods.includes('session/set_config_option'), 'the mode changes reached it');
  } finally {
    runtime.close?.();
  }
});
