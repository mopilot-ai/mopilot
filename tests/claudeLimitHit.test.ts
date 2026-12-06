// electron/harness/claude/adapter.cjs: a chat with nowhere to move at its usage limit is told to main (limitHit), whether
// or not a window is open, for the limit continuation (electron/session/limitContinue.cjs); a lapsed login is not a limit.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, selectSegment, tick } from './support/controller/fixture.ts';
import { useFakeClock as installFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');
const { claudeInstances } = require('../electron/identity/drivers/claude.cjs');
const { attachLimitContinue } = require('../electron/app/limitContinue.cjs');
const { SETTLE_MS } = require('../electron/session/limitContinue.cjs');
const { quotaOf } = require('../electron/session/orchestration/autoHarness.cjs');

const CHAT = 'claude:s1';

function adapter(emitReturns: boolean, limitHit?: (chatId: string, info?: object) => void, overrides: object = {}) {
  return new ClaudeAdapter({
    api: {
      isLive: () => false,
      accounts: () => ({ active: 'default', accounts: [{ id: 'default', loggedIn: true }] }),
      metered: () => false,
      keyMode: () => true,
    },
    state: new SessionStore(),
    prefs: () => null,
    send: async () => ({}),
    enqueue: () => {},
    chatOf: (key: string) => key,
    ref: () => ({ kind: 'claude', id: 's1', instance: null, key: CHAT }),
    emit: () => emitReturns,
    setGoal: () => {},
    moved: () => {},
    notifyLimit: () => {},
    ...(limitHit ? { limitHit } : {}),
    ...overrides,
  });
}

test('a limit with nowhere to move is told to main, with a window open or not; a lapsed login is not one', () => {
  for (const emitReturns of [true, false]) {
    const hits: string[] = [];
    adapter(emitReturns, (chatId) => hits.push(chatId)).unresolved(CHAT, CHAT, 'limit');
    assert.deepEqual(hits, [CHAT], `window ${emitReturns}`);
  }
  const hits: string[] = [];
  adapter(false, (chatId) => hits.push(chatId)).unresolved(CHAT, CHAT, 'expired');
  assert.deepEqual(hits, []);
  // main wired nothing: the default hook does nothing
  assert.doesNotThrow(() => adapter(false).unresolved(CHAT, CHAT, 'limit'));
});

const WEEKLY = "You've hit your weekly limit · resets Dec 7 at 2am (Asia/Taipei)";
const LIMIT_REPLY = { type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: WEEKLY }] } };

async function globalTurn(t: TestContext) {
  const clock = installFakeClock(t, 1_000_000);
  const h = setup();
  const id = 'global-auto';
  selectSegment(h.c, h.chats, id, [['claude', 's1']]);
  h.chats.patchMeta(id, { config: { autoRoute: 'global' } });
  const view = { active: 'default', accounts: [{ id: 'default', email: null, loggedIn: true }] };
  const a = adapter(false, (...args) => h.c.onLimit(...args), {
    api: { accounts: () => view, keyMode: () => true },
    state: h.state,
    ref: (chatId: string) => h.c.ref(chatId),
    chatOf: (key: string) => h.c.chatOf(key),
  });
  const instances = () => claudeInstances(view, { set: true, mode: 'apiKey', baseUrl: null }, false, a.marks, clock.now());
  const quota = (kind: string) =>
    kind === 'claude' ? quotaOf(instances(), kind) : { limited: false, payPerUse: null, fraction: 0.4, units: 0.4 };
  h.c.switcher.perform = async (_id: string, pick: { harness: string }) => {
    assert.equal(pick.harness, 'codex');
    selectSegment(h.c, h.chats, id, [
      ['claude', 's1'],
      ['codex', 'next'],
    ]);
    return { ready: true, prefix: '<handoff>' };
  };
  attachLimitContinue({
    live: { controller: h.c, chats: h.chats },
    orchestrator: { o: { controller: h.c, kinds: () => ['claude', 'codex'], quota, usable: async () => true } },
    prefs: () => ({ autoContinueOnLimit: false, autoSwitchHarnessOnLimit: false }),
    broadcastAll() {},
  });
  assert.equal((await h.c.send(id, { text: 'Keep working', opts: { human: true } }, null, true)).action, 'started');
  const hear = (msg: object) => {
    const event = { kind: 'message', key: CHAT, msg, account: 'default', login: true, plan: true };
    h.c.onClaudeEvent(event);
    a.observe(event);
  };
  const settle = async () => {
    clock.advance(SETTLE_MS);
    await tick();
  };
  return { execs: h.execs, hear, settle, instances, quota };
}

test('Global Auto continues a Claude weekly-limit turn on a subscription even when the registry lists an active key', async (t) => {
  const { hear, settle, execs, instances, quota } = await globalTurn(t);
  hear(LIMIT_REPLY);
  hear({ type: 'result', subtype: 'success', is_error: true, result: WEEKLY });
  assert.equal(instances()[0].limited, true, 'the native turn did run on the exhausted plan');
  assert.equal(quota('claude').limited, false, 'the active key masks the plan limit in the harness-wide snapshot');
  await settle();
  assert.deepEqual(
    execs.map((e) => [e.ref.kind, e.item.text]),
    [
      ['claude', 'Keep working'],
      ['codex', 'Continue'],
    ],
  );
  assert.equal(execs[1].item.opts.prefix, '<handoff>');
});

test('a Claude subagent limit cannot acquire the parent chat’s automatic continuation', async (t) => {
  const { hear, settle, execs, instances } = await globalTurn(t);
  hear({ ...LIMIT_REPLY, parent_tool_use_id: 'child-agent' });
  assert.equal(instances()[0].limited, false, 'an assistant error from a subagent does not mark the parent login');
  hear({
    type: 'rate_limit_event',
    parent_tool_use_id: 'child-agent',
    rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 1 },
  });
  hear({ type: 'result', subtype: 'success', is_error: true, result: 'A different parent error' });
  await settle();
  assert.deepEqual(
    execs.map((e) => [e.ref.kind, e.item.text]),
    [['claude', 'Keep working']],
  );
});

test('Global Auto drops a quota hit when the parent turn recovers and answers successfully', async (t) => {
  const { hear, settle, execs } = await globalTurn(t);
  hear(LIMIT_REPLY);
  hear({ type: 'result', subtype: 'success', is_error: false, result: 'Recovered' });
  await settle();
  assert.deepEqual(
    execs.map((e) => [e.ref.kind, e.item.text]),
    [['claude', 'Keep working']],
  );
});

test('Claude reporting idle without a result still continues after a rejected quota', async (t) => {
  const { hear, settle, execs } = await globalTurn(t);
  const state = { type: 'system', subtype: 'session_state_changed' };
  hear({ ...state, state: 'running' });
  hear({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 1 } });
  hear({ ...state, state: 'idle' });
  await settle();
  assert.deepEqual(
    execs.map((e) => [e.ref.kind, e.item.text]),
    [
      ['claude', 'Keep working'],
      ['codex', 'Continue'],
    ],
  );
});
