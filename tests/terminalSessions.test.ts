// electron/harness/terminal/sessions.cjs: which conversation a terminal agent really had, from what its CLI printed and kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { printedSession, claudeSessionExists, codexSessionExists } = require('../electron/harness/terminal/sessions.cjs');

test('the session an agent printed on exit is the last one, read through colours and carriage returns', () => {
  const out = 'noise\r\n\x1b[1mResume this session with:\x1b[0m\r\nclaude --resume c6e4d7b3-79b9-4500-8fc4-30e0e06f8624\r\n';
  assert.equal(printedSession(out, 'claude', ['--resume']), 'c6e4d7b3-79b9-4500-8fc4-30e0e06f8624');
  assert.equal(printedSession(`claude --resume a\nclaude --resume b`, 'claude', ['--resume']), 'b');
  assert.equal(printedSession('To continue, run codex resume 019a-b', 'codex', ['resume']), '019a-b');
  assert.equal(printedSession('nothing printed', 'claude', ['--resume']), null);
  // an id that is not an id (a flag) is no session
  assert.equal(printedSession('claude --resume --verbose', 'claude', ['--resume']), null);
  // only the end of a long output is read
  assert.equal(printedSession(`claude --resume old\n${'x'.repeat(5000)}`, 'claude', ['--resume']), null);
});

test('Claude Code has a conversation when its transcript is in a project folder of the config folder it runs with', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-sessions-'));
  fs.mkdirSync(path.join(dir, 'projects', '-repo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projects', '-repo', 'abc.jsonl'), '{}\n');
  assert.equal(claudeSessionExists(dir, 'abc'), true);
  assert.equal(claudeSessionExists(dir, 'nope'), false);
  assert.equal(claudeSessionExists(path.join(dir, 'other'), 'abc'), false);
  // no folder named: the CLI's own, which this test machine need not have
  assert.equal(typeof claudeSessionExists('', 'abc-not-a-session-1f2e3d'), 'boolean');
});

test('Codex has a conversation when a rollout for the thread is under its home', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'term-sessions-'));
  const day = path.join(home, 'sessions', '2026', '12', '01');
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, 'rollout-2026-12-01T10-00-00-thread-1.jsonl'), '{}\n');
  fs.writeFileSync(path.join(home, 'sessions', 'stray.txt'), '');
  assert.equal(codexSessionExists(home, 'thread-1'), true);
  assert.equal(codexSessionExists(home, 'thread-2'), false);
  assert.equal(codexSessionExists(path.join(home, 'none'), 'thread-1'), false);
  assert.equal(typeof codexSessionExists('', 'not-a-thread-1f2e3d'), 'boolean');
});
