// opencode 2.x keeps a turn's background children and shells running after session/prompt answered, and a finished shell
// wakes the session to work on its output with no prompt. Those updates are that turn's work, not an unattended harness:
// they join the turn that ended, so MoPilot neither cancels them nor writes "started working with no message running"
// (electron/harness/acp/quirkHooks.cjs turnOf, electron/harness/quirks/opencode.cjs lateWork). An ask from that work is
// still refused without a card, as outside any prompt, but is not noted as an unattended harness. A harness without
// lateWork keeps the guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { recordSessionUpdate } = require('../electron/harness/acp/sessionUpdates.cjs');
const { requestPermission } = require('../electron/harness/acp/permission.cjs');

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
  const chat: any = { key: `acp:${harness}:chat`, harness, state: null, loading: false, prompting: null, lastTurnId: 'at-last' };
  return { host, chat, recorded, published, unattended };
}

const turns = (recorded: any[]) => recorded.map((entry) => entry[1].turnId);

test('opencode: work that arrives after its turn ended joins that turn and is not unattended', () => {
  const f = fixture('opencode');
  assert.equal(Q.quirks('opencode').lateWork, true);
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call', toolCallId: 'call_1', status: 'pending' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed' });
  recordSessionUpdate(f.host, f.chat, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'still going' } });
  assert.deepEqual(f.unattended, [], 'no second stop, and nothing for the user to read as the harness acting on its own');
  assert.deepEqual(turns(f.recorded), ['at-last', 'at-last', 'at-last']);
  assert.deepEqual(
    f.recorded.map((entry) => entry[1].update.sessionUpdate),
    ['tool_call', 'tool_call_update', 'agent_thought_chunk'],
  );
  assert.ok(f.published.every((event) => event.kind === 'update' && event.turnId === 'at-last'));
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
