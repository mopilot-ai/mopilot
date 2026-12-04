// The terminal-chat list and Add over IPC (electron/app/ipc/harnesses.cjs `acp:nativeList`, `acp:adopt`): one adopter over the ACP host's transcripts, errors as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const { register } = createRequire(import.meta.url)('../electron/app/ipc/harnesses.cjs');

function registered(live: any) {
  const handlers = new Map<string, Function>();
  register(
    { handle: (ch: string, f: Function) => handlers.set(ch, f), on: () => undefined },
    {
      live,
      handle: () => undefined,
      broadcastAll: () => undefined,
    },
  );
  return (ch: string, ...a: unknown[]) => handlers.get(ch)!({}, ...a);
}

test('the list answers from the real readers, an unknown harness is refused, and Add answers a key or its reason', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adopt-ipc-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const appended: unknown[] = [];
  const ask = registered({ acpHost: { items: { append: (...a: unknown[]) => appended.push(a) }, list: async () => [] } });
  assert.deepEqual(await ask('acp:nativeList', 'opencode'), []);
  await assert.rejects(ask('acp:nativeList', 'kimi'), /no terminal chats/);
  assert.deepEqual(await ask('acp:adopt', 'kimi', 'x'), { error: 'This harness has no terminal chats to add.' });
  assert.deepEqual(await ask('acp:adopt', 'opencode', '../x'), { error: 'Not a session.' });
  assert.deepEqual(appended, []);
});

test('Add over IPC answers the new chat of a session the real database holds', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adopt-ipc-ok-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const dir = path.join(home, '.local', 'share', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'opencode.db'));
  db.exec('CREATE TABLE session (id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER)');
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.exec('CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.prepare('INSERT INTO session VALUES (?,?,?,?,?)').run('ses_ipc_one', home, 'One', 1_700_000_000_000, 1_700_000_000_000);
  db.prepare('INSERT INTO message VALUES (?,?,?,?)').run('m1', 'ses_ipc_one', 1, JSON.stringify({ role: 'user' }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?)').run('p1', 'm1', 'ses_ipc_one', 1, JSON.stringify({ type: 'text', text: 'hi' }));
  db.close();
  const appended: unknown[] = [];
  const ask = registered({ acpHost: { items: { append: (...a: unknown[]) => appended.push(a) }, list: async () => [] } });
  const answer = (await ask('acp:adopt', 'opencode', 'ses_ipc_one')) as { key?: string };
  assert.match(answer.key ?? '', /^acp:opencode:/);
  assert.ok(appended.length > 2);
});
