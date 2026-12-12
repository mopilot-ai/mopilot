// The Claude session's Remote Control report reaches the chat's state (electron/session/controllerEvents.cjs): the
// session's own report in the shape the window reads, and nothing from a process that isn't the chat's current one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');

test("the link as the session reports it, and not a replaced process's", () => {
  // the chat's earlier Claude session is no longer its current one
  const rec = (id: string) => ({
    id,
    segments: [
      { kind: 'claude', nativeId: 'old' },
      { kind: 'claude', nativeId: id },
    ],
  });
  const state = new SessionStore();
  const c = new ChatController({
    state,
    chats: { record: rec, records: new Map([['cl1', rec('cl1')]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
  });
  const remote = () => state.get('cl1').remoteControl;
  assert.equal(remote(), null);
  const url = 'https://claude.ai/code/session_a';
  c.onClaudeEvent({ key: 'claude:cl1', kind: 'remoteControl', state: 'on', url, error: null, wanted: true });
  assert.deepEqual(remote(), { state: 'on', url, error: null, wanted: true });
  c.onClaudeEvent({ key: 'claude:cl1', kind: 'remoteControl', state: 'error', url: null, error: 'timed out', wanted: true });
  assert.deepEqual(remote(), { state: 'error', url: null, error: 'timed out', wanted: true });
  c.onClaudeEvent({ key: 'claude:cl1', kind: 'remoteControl', state: 'off' });
  assert.deepEqual(remote(), { state: 'off', url: null, error: null, wanted: false });
  c.onClaudeEvent({ key: 'claude:old', kind: 'remoteControl', state: 'on', url, wanted: true });
  assert.equal(remote().state, 'off');
});

test("a new process clears the last one's verdict: an unavailable answer from a CLI on credits does not lock the switch", () => {
  // the chat's earlier process ('claude:old2') is still known to it, but not its current one
  const rec = (id: string) => ({
    id,
    segments: [
      { kind: 'claude', nativeId: 'old2' },
      { kind: 'claude', nativeId: id },
    ],
  });
  const state = new SessionStore();
  const c = new ChatController({
    state,
    chats: { record: rec, records: new Map([['cl2', rec('cl2')]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
  });
  const remote = () => state.get('cl2').remoteControl;
  assert.equal(remote(), null);
  const error = "Remote Control isn't available for this login.";
  c.onClaudeEvent({ key: 'claude:cl2', kind: 'remoteControl', state: 'unavailable', url: null, error, wanted: false });
  assert.equal(remote().state, 'unavailable');
  // the chat's process restarts on new credentials (a subscription): its CLI is asked again
  c.onClaudeEvent({ key: 'claude:cl2', kind: 'processStarted', cwd: '/x' });
  assert.equal(remote(), null);
  // a process that isn't the chat's current one changes nothing
  c.onClaudeEvent({ key: 'claude:cl2', kind: 'remoteControl', state: 'unavailable', url: null, error, wanted: false });
  c.onClaudeEvent({ key: 'claude:old2', kind: 'processStarted', cwd: '/x' });
  assert.equal(remote().state, 'unavailable');
});
