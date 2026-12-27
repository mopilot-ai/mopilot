// nativeFamily names Claude Code and Codex and no other agent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeFamily } from '../src/harness/nativeFamily';

test('Claude Code and Codex are the native families; any other agent, a terminal and nonsense are none', () => {
  assert.equal(nativeFamily('claude'), 'claude');
  assert.equal(nativeFamily('codex'), 'codex');
  assert.equal(nativeFamily('acp:opencode'), null);
  assert.equal(nativeFamily('terminal:claude'), null);
  assert.equal(nativeFamily('nothing'), null);
});
