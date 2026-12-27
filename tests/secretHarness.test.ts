// Saved secrets on the harness paths: live command output, a sub-agent's transcript, an ACP card and a sweep of two files.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fakes, load, fakeBin, home, lastQuery, until } from './support/electron-claude.ts';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { requestPermission } = require('../electron/harness/acp/permission.cjs');
const { recordSessionUpdate } = require('../electron/harness/acp/sessionUpdates.cjs');
const { createSecretVault } = require('../electron/platform/secretVault.cjs');

const VALUE = 'live-output-value-1';
redactor.add('LIVE', VALUE);

test('live output of a running command reaches the windows with name and dots', async () => {
  const t = load();
  fakes.onQuery = (q: any) => {
    q.getTaskOutput = async () => ({ output: `token ${VALUE}` });
  };
  const key = 'claude:live';
  await t.claude.send(key, { bin: fakeBin('secret/claude'), sessionId: 'live', ephemeral: true }, { role: 'user', content: 'go' });
  lastQuery().push({ type: 'system', subtype: 'task_started', task_type: 'local_bash', task_id: 'b1', tool_use_id: 'tu1' });
  const shown = () => t.events.find((e: any) => e.msg?.subtype === 'sage_bash_output');
  await until('the live output', () => !!shown());
  assert.equal(shown().msg.output, `token LIVE ${DOTS}`);
  lastQuery().push({ type: 'system', subtype: 'task_notification', task_id: 'b1' });
  await t.call('claude:control', key, 'close');
  // a session with no transcript on disk has no sidecar file to read for its sub-agent
  const read = await t.call('claude:subagentItems', 'no-such-session', 'a0123456789abcdef', { chatId: 'c', cwd: '/r' });
  assert.equal(read ?? null, null);
});

test("a sub-agent's stored messages come with name and dots, with a sidecar file, without one and with no transcript", async () => {
  const t = load();
  const agent = 'a0123456789abcdef';
  const project = path.join(home, '.claude', 'projects', 'p');
  mkdirSync(path.join(project, 'with', 'subagents'), { recursive: true });
  for (const sid of ['with', 'without']) writeFileSync(path.join(project, `${sid}.jsonl`), '{}\n');
  writeFileSync(path.join(project, 'with', 'subagents', `agent-${agent}.jsonl`), '{}\n');
  const said = { type: 'assistant', uuid: 'u1', message: { role: 'assistant', content: [{ type: 'text', text: VALUE }] } };
  fakes.sdk.getSubagentMessages = async () => [said];
  for (const sid of ['with', 'without', 'absent']) {
    const read = String(await t.call('claude:subagentItems', sid, agent, { chatId: 'c', cwd: '/r', settled: true }));
    assert.ok(read.includes(`LIVE ${DOTS}`) && !read.includes(VALUE), sid);
  }
  fakes.sdk.getSubagentMessages = async () => [];
});

test('an ACP permission card shows dots, with its warning, and an update that is none is dropped', async () => {
  const events: any[] = [];
  const host: any = {
    perms: new Map(),
    permSeq: 0,
    items: {},
    quirksOf: () => ({ securityWarning: () => 'Careful' }),
    emitEvent: (e: any) => events.push(e),
  };
  const chat = { key: 'acp:x:1', harness: 'x', prompting: { turnId: 't' }, state: {} };
  void requestPermission(host, chat, { options: [], toolCall: { title: `curl ${VALUE}` } }, undefined);
  await until('the card', () => events.length > 0);
  assert.equal(events[0].warning, 'Careful');
  assert.equal(events[0].toolCall.title, `curl LIVE ${DOTS}`);
  recordSessionUpdate(host, chat, null, undefined);
  assert.equal(events.length, 1);
});

test('a sweep keeps the last use of the file that was read and leaves the other', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'secrets-two-'));
  const safe = fakes.safe;
  const now = Date.now();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor(), now: () => now });
  const read = vault.save('c', 'READ', 'value-read');
  vault.save('c', 'IDLE', 'value-idle');
  utimesSync(read.path, new Date(now + 60_000), statSync(read.path).mtime);
  vault.sweep();
  assert.deepEqual(
    vault.list().map((s: any) => s.usedAt),
    [now + 60_000, now],
  );
});
