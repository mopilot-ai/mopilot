// src/session/harness/acp.ts: a turn sent in a basic harness's own plan mode is a plan turn (it ends in the plan card), as one sent with Plan on is. A new chat's first message shows before its session exists, so the mode is read when the prompt goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fx, reset, tick } from './support/harness-logic-fakes.ts';
const acp = await import('../src/session/harness/acp.ts');

let listener: any;
async function start() {
  reset();
  if (listener) return listener;
  (globalThis as any).window = new EventTarget();
  fx.native.acp = {
    onEvent: (f: any) => (listener = f),
    onItems() {},
    onHarnesses() {},
    onSignIns() {},
    signIns: async () => ({}),
    onUsage() {},
    usage: async () => ({ readable: [], usage: {} }),
    harnesses: async () => [],
    list: async () => [],
  };
  acp.startAcp();
  await tick();
  return listener;
}
const withMode = (current: string) => ({ acp: { modes: { currentModeId: current, availableModes: [{ id: current }] } } }) as any;
const planMode = (id: string) => !!fx.state.runtime[id]?.turns?.[0]?.planMode;
const message = (event: any, chatId: string, clientId: string) => {
  event({ kind: 'turnStarting', key: `acp:opencode:${chatId}`, chatId, clientId, text: 'x', attachments: [] });
};
const accepted = (event: any, chatId: string, clientId: string) =>
  event({ kind: 'turnStarted', key: `acp:opencode:${chatId}`, chatId, clientId, text: 'x' });

test('only a chat whose mode is plan sends plan turns', async () => {
  const event = await start();
  Object.assign(fx.sessions, { p: withMode('plan'), q: withMode('ask') });
  for (const [chatId, clientId] of [
    ['p', 'a'],
    ['q', 'b'],
  ]) {
    message(event, chatId, clientId);
    accepted(event, chatId, clientId);
  }
  assert.deepEqual([planMode('p'), planMode('q')], [true, false]);
});

test('a new chat’s first message: its session, and so its mode, exists only once the prompt went out', async () => {
  const event = await start();
  message(event, 'n', 'first');
  // no session yet: nothing to read at the time the message shows
  assert.equal(planMode('n'), false);
  // main opened the session in plan mode and sent the prompt
  fx.sessions.n = withMode('plan');
  accepted(event, 'n', 'first');
  assert.equal(planMode('n'), true);
  // a first message into a session that opened in another mode stays a normal turn
  message(event, 'm', 'again');
  fx.sessions.m = withMode('build');
  accepted(event, 'm', 'again');
  assert.equal(planMode('m'), false);
});

test('only the turn that carries the accepted message is flagged: by its pending id, or by its message once the harness named the turn', async () => {
  const event = await start();
  const turn = (id: string, items: any[]) => ({ id, items, status: 'inProgress' });
  const said = (clientId: string) => ({ type: 'userMessage', clientId });
  fx.sessions.r = withMode('plan');
  fx.state.runtime.r = {
    turns: [
      turn('earlier', [said('old'), { type: 'agentMessage', text: 'done' }]),
      turn('named', [{ type: 'agentMessage', text: 'first' }, said('now')]),
      turn('pending-other', [said('other')]),
    ],
  };
  accepted(event, 'r', 'now');
  const flagged = () => fx.state.runtime.r.turns.map((t: any) => !!t.planMode);
  // the turn the harness named holds the message; the earlier and the other pending turn are left alone
  assert.deepEqual(flagged(), [false, true, false]);
  // the pending turn matches by its id before any message is looked at
  fx.state.runtime.r.turns.push(turn('pending-late', [{ type: 'agentMessage', text: 'x' }]));
  accepted(event, 'r', 'late');
  assert.deepEqual(flagged(), [false, true, false, true]);
});
