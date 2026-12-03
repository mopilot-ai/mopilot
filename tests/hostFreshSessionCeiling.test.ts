// A Codex thread or a Claude Code session a Host starts fresh (a switch to it, a new chat) begins on the default permission, yet every turn takes its permission from the chat's config under the owner's ceiling (#6083): a Read-only ceiling runs the first turn read-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createCodexFamily } from '../host/src/codexFamily.mjs';
import { setup, until, keyOf, idle } from './support/host/claudeKit.ts';

const require = createRequire(import.meta.url);
const { chatPrefs, turnParams } = require('../electron/harness/codexParams.cjs');

test('Codex: a thread started at the default permission still gets the ceiling in the sandbox and approval of its first turn', () => {
  const ctx: any = {
    paths: { dataDir: '/data' },
    state: { has: () => true, get: () => ({ approvals: [], turn: 'idle' }), all: () => [] },
    chats: { records: new Map(), metas: new Map(), get: () => null, patchMeta: () => undefined, commit: () => true },
    controller: () => ({ chatOf: (id: string) => id, ref: () => ({ kind: 'codex', id: 'th', key: 'th' }), invalidate: () => undefined }),
    emit: () => undefined,
    ceiling: () => 'read-only',
  };
  const family = createCodexFamily({ env: {}, which: () => '/bin/codex', probe: (async () => true) as any, now: () => 1000 })(ctx);
  family.codex.server.send = () => undefined;
  family.codex.server.stop = () => undefined;
  // the chat saved no permission: the Host's pref is 'default', and the ceiling decides
  const prefs = chatPrefs({ permission: 'default' }, family.codex.chatConfig('chat'));
  const params = turnParams('th', 'c1', { text: 'hi', opts: {} }, prefs, '/repo');
  assert.equal(params.sandboxPolicy.type, 'readOnly');
  assert.equal(params.approvalPolicy, 'on-request');
  const open = chatPrefs({ permission: 'default' }, null);
  assert.notEqual(turnParams('th', 'c1', { text: 'hi', opts: {} }, open, '/repo').sandboxPolicy.type, 'readOnly');
});

test('Claude Code: a chat with no saved permission runs its first prompt under the ceiling', async () => {
  const h = setup(undefined, undefined, () => 'read-only');
  try {
    const key = keyOf();
    await h.sessions.chatRuntime.prepare({ chatId: key, harness: 'claude', cwd: h.dir });
    await h.sessions.chatRuntime.send({ key, text: 'first', cwd: h.dir });
    await idle(h, key);
    await until(() => h.fake.queries.length > 0);
    assert.equal(h.fake.queries[0].options.permissionMode, 'dontAsk');
  } finally {
    await h.close();
  }
});
