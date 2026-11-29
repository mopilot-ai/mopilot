// What main's chat sessions (electron/app/sessions.cjs) read for a terminal chat: it is never temporary, and its folder
// is the one main keeps with its terminal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTemporarySegment } = require('../electron/app/temporarySegments.cjs');
const { terminalCwdReader } = require('../electron/harness/terminal/chats.cjs');

test('a temporary native session is Codex’s ephemeral thread or Claude Code’s; a basic or terminal chat never is', () => {
  const codex = { meta: new Map([['th1', { ephemeral: true }]]) };
  const claudeTurns = { sessions: new Map([['claude:s1', { ephemeral: true }]]) };
  const temporary = createTemporarySegment({ codex, claudeTurns });
  assert.equal(temporary({ kind: 'codex', id: 'th1', key: 'th1' }), true);
  assert.equal(temporary({ kind: 'codex', id: 'th2', key: 'th2' }), false);
  assert.equal(temporary({ kind: 'claude', id: 's1', key: 'claude:s1' }), true);
  assert.equal(temporary({ kind: 'claude', id: 's2', key: 'claude:s2' }), false);
  assert.equal(temporary({ kind: 'acp:kimi', id: 'a', key: 'acp:kimi:a' }), false);
  assert.equal(temporary({ kind: 'terminal:aider', id: 't1', key: 'terminal:aider:t1' }), false);
  assert.throws(() => temporary({ kind: 'nope', id: 'x', key: 'x' }), /Unknown harness kind/);
});

test('a terminal segment’s folder is its terminal’s, and none before the terminals are up', () => {
  const live: any = {};
  const cwdOf = terminalCwdReader(live);
  assert.equal(cwdOf('terminal:aider:t1'), null);
  live.terminalChats = { cwdOf: (key: string) => (key === 'terminal:aider:t1' ? '/repo' : null) };
  assert.equal(cwdOf('terminal:aider:t1'), '/repo');
  assert.equal(cwdOf('terminal:aider:other'), null);
});
