// opencode 2.x keeps a turn's background children and shells running after session/prompt answered, and a finished shell
// wakes the session to work on its output with no prompt. That work is a turn of its own, not an unattended harness: each
// burst gets a new turn id and ends once it goes quiet with no call of its own running (electron/harness/acp/lateWork.cjs),
// so the chat shows each wake-up's work and reply in view instead of folding them into the turn that already ended (#6260).
// A child's update, or a setting, with no late turn open still joins the turn that last ended. An ask from that work is still
// refused without a card, as outside any prompt, but is not noted as an unattended harness. A harness without lateWork keeps
// the guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { recordSessionUpdate } = require('../electron/harness/acp/sessionUpdates.cjs');
const { requestPermission } = require('../electron/harness/acp/permission.cjs');
const { endLate, QUIET_MS } = require('../electron/harness/acp/lateWork.cjs');

/** A host enough for recordSessionUpdate and requestPermission: what it records, publishes and calls unattended. */
function fixture(harness: string) {
  const quirks = Q.quirks(harness);
  const recorded: any[] = [];
  const published: any[] = [];
  const unattended: any[] = [];
  const host = {
    quirksOf: (id: string) => (id === harness ? quirks : null),
    items: { append: (...a: any[]) => recorded.push(a), appendUpdate: (...a: any[]) => recorded.push(a) },
    now: () => 1,
    emitEvent: (e: any) => published.push(e),
    unattended: (...a: any[]) => unattended.push(a),
  };
  const chat: any = {
    key: `acp:${harness}:chat`,
    harness,
    cwd: '/repo',
    state: null,
    loading: false,
    prompting: null,
    lastTurnId: 'at-last',
  };
  return { host, chat, recorded, published, unattended };
}

const turns = (recorded: any[]) => recorded.map((entry) => entry[1].turnId);

test('opencode: work after its turn ended is a turn of its own, ended once it goes quiet, and is not unattended', (t) => {
  const clock = useFakeClock(t);
  const f = fixture('opencode');
  assert.equal(Q.quirks('opencode').lateWork, true);
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'call_1', status: 'pending' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } });
  assert.deepEqual(f.unattended, [], 'no second stop, and nothing for the user to read as the harness acting on its own');
  const late = turns(f.recorded)[0];
  assert.match(late, /^late-/);
  assert.notEqual(late, 'at-last', 'never the turn that already ended');
  assert.deepEqual(turns(f.recorded), [late, late, late]);
  // it opens with a start that names no message and is marked late, then its updates
  assert.deepEqual(f.published[0], { key: f.chat.key, kind: 'turnStart', turnId: late, cwd: '/repo', late: true });
  assert.ok(f.published.slice(1).every((event) => event.kind === 'update' && event.turnId === late));
  // quiet for less than the wait: still working
  clock.advance(QUIET_MS - 1);
  assert.equal(f.chat.late?.turnId, late);
  clock.advance(1);
  assert.equal(f.chat.late, null);
  assert.deepEqual(f.recorded.at(-1), [f.chat.key, { t: 'end', turnId: late, stopReason: 'end_turn', at: 1 }]);
  assert.deepEqual(f.published.at(-1), { key: f.chat.key, kind: 'turnEnd', turnId: late, stopReason: 'end_turn', error: null, late: true });
  assert.equal(f.chat.lastTurnId, late, 'the late turn is the one that last ended now');
  // the next wake-up is a turn of its own again
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'again' } });
  const next = f.chat.late.turnId;
  assert.notEqual(next, late);
  assert.equal(turns(f.recorded).at(-1), next);
});

test('opencode: a call of its own still running holds the late turn open until it answers', (t) => {
  const clock = useFakeClock(t);
  const f = fixture('opencode');
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'long', status: 'in_progress' });
  clock.advance(QUIET_MS * 4);
  assert.ok(f.chat.late, 'a silent shell is work, not quiet');
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'long', status: 'failed' });
  clock.advance(QUIET_MS);
  assert.equal(f.chat.late, null);
  assert.equal(f.published.at(-1).kind, 'turnEnd');
});

test('opencode: an update that names no status after a call completed does not hold the late turn open', (t) => {
  const clock = useFakeClock(t);
  const f = fixture('opencode');
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'new' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'new', status: 'completed' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'new', content: [] });
  clock.advance(QUIET_MS);
  assert.equal(f.chat.late, null);
});

test("opencode: a child's update or a setting opens no late turn; once one is open they join it, and a child's call holds nothing", (t) => {
  const clock = useFakeClock(t);
  const f = fixture('opencode');
  const child = { _meta: { 'opencode/child-session': { id: 'ses_child', status: 'running' } } };
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'c_child', status: 'pending', ...child });
  recordSessionUpdate(f.host, f.chat, {
    sessionUpdate: 'tool_call',
    toolCallId: 'c_sub',
    status: 'pending',
    _meta: { parentToolCallId: 'task' },
  });
  recordSessionUpdate(f.host, f.chat, {
    sessionUpdate: 'tool_call',
    toolCallId: 'c_sub2',
    status: 'pending',
    _meta: { parentToolUseId: 'task' },
  });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'usage_update', used: 5, size: 10 });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'meta_null', status: 'pending', _meta: null });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'meta_text', status: 'completed', _meta: 'x' });
  assert.deepEqual(turns(f.recorded).slice(0, 4), ['at-last', 'at-last', 'at-last', 'at-last']);
  const late = turns(f.recorded)[4];
  assert.match(late, /^late-/, 'its own call (meta without a child) opens one');
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'meta_null', status: 'completed' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'c_child2', status: 'pending', ...child });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'usage_update', used: 6, size: 10 });
  assert.deepEqual(turns(f.recorded).slice(5), [late, late, late, late]);
  clock.advance(QUIET_MS);
  assert.equal(f.chat.late, null, "the child's open call does not hold the chat's own turn");
  assert.deepEqual(f.unattended, []);
});

test('ending a late turn when none is open does nothing; an end with an error says it', () => {
  const f = fixture('opencode');
  endLate(f.host, f.chat);
  assert.deepEqual(f.recorded, []);
  f.chat.late = { turnId: 'late-x', calls: new Set(), timer: null };
  endLate(f.host, f.chat, 'error', 'opencode exited (1)');
  assert.deepEqual(f.recorded, [[f.chat.key, { t: 'end', turnId: 'late-x', stopReason: 'error', error: 'opencode exited (1)', at: 1 }]]);
  assert.equal(f.published[0].error, 'opencode exited (1)');
});

test('a running prompt owns its updates, whatever the harness does after one', () => {
  const f = fixture('opencode');
  f.chat.prompting = { turnId: 'at-live' };
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'call_2' });
  assert.deepEqual(f.unattended, []);
  assert.deepEqual(turns(f.recorded), ['at-live']);
});

test('with no turn yet ended there is nothing to join, so the unattended stop stands', () => {
  const f = fixture('opencode');
  f.chat.lastTurnId = null;
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'call_3' });
  assert.deepEqual(f.unattended, [[f.chat, 'tool call']]);
  assert.deepEqual(turns(f.recorded), [null]);
});

test('a harness without lateWork keeps the guard for a tool call outside a prompt', () => {
  const f = fixture('kimi');
  assert.equal(Q.quirks('kimi').lateWork, undefined);
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'call_4' });
  assert.deepEqual(f.unattended, [[f.chat, 'tool call']]);
  assert.deepEqual(turns(f.recorded), [null]);
});

test('opencode: an ask from work outliving its turn is refused without the unattended note', () => {
  const f = fixture('opencode');
  const answer = requestPermission(f.host, f.chat, { toolCall: { toolCallId: 'call_5', kind: 'execute' }, options: [] });
  assert.deepEqual(answer, { outcome: { outcome: 'cancelled' } }, 'no card outside a prompt, as any harness');
  assert.deepEqual(f.unattended, [], 'its own background ask is not a harness acting on its own');
});

test('another harness keeps the unattended note for a permission outside a prompt', () => {
  const f = fixture('kimi');
  const answer = requestPermission(f.host, f.chat, { toolCall: { toolCallId: 'call_6', kind: 'execute' }, options: [] });
  assert.deepEqual(answer, { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(f.unattended, [[f.chat, 'permission']]);
});
