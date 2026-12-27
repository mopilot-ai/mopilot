// Main's own compaction of an idle chat on the Claude adapter (electron/harness/claude/adapter.cjs): a usage limit or lapsed login in it marks the login and moves, cards and fails nothing; it does not pick another login before it starts; its turnStarted says it is silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');

const CHAT = 'claude:s1';
const ref = (chatId: string) => ({ kind: 'claude', id: chatId.replace(/^claude:/, ''), instance: null, key: chatId });
const NOW = 1_000_000;
const TWO = {
  active: 'default',
  accounts: [
    { id: 'default', loggedIn: true },
    { id: 'work', loggedIn: true },
  ],
};

function setup() {
  const state = new SessionStore();
  const events: any[] = [];
  const moved: any[] = [];
  const limits: any[] = [];
  const live = new Set<string>();
  const adapter = new ClaudeAdapter({
    api: {
      isLive: (k: string) => live.has(k),
      control: async () => {},
      sessionCwd: () => null,
      accounts: () => TWO,
      metered: () => false,
    },
    probeInfo: () => null,
    state,
    prefs: () => null,
    send: async (_chatId: string, key: string) => (live.add(key), {}),
    enqueue: () => {},
    chatOf: (key: string) => key,
    ref,
    emit: (e: any) => (events.push(e), true),
    setGoal: (chatId: string, goal: any) => state.patch(chatId, { goal }),
    moved: (chatId: string, m: any) => void moved.push({ chatId, ...m }),
    notifyLimit: (chatId: string, reason: string) => void limits.push([chatId, reason]),
    graceMs: 0,
    resumeMs: 0,
    now: () => NOW,
  });
  return { adapter, state, events, moved, limits };
}

test("a usage limit during main's own compaction of an idle chat marks the login and moves, cards and fails nothing", () => {
  const t = setup();
  t.state.patch(CHAT, { activeTurn: { id: 'ct-1', human: false, compact: true, silent: true } });
  t.adapter.limited(CHAT, CHAT, 'default', 'limit');
  assert.equal(t.moved.length, 0, 'the chat did not move to another login');
  assert.equal(t.adapter.resume.has(CHAT), false);
  assert.equal(t.adapter.stuck.has(CHAT), false);
  assert.deepEqual(t.limits, []);
  assert.ok(t.adapter.marks.get('default')?.limitedUntil, 'the login is marked');
  // a lapsed login says nothing either, and marks nothing
  t.adapter.limited(CHAT, CHAT, 'work', 'expired');
  assert.equal(t.moved.length, 0);
  assert.equal(t.adapter.marks.get('work')?.expired, undefined);
  // the person's own turn still moves
  t.state.patch(CHAT, { activeTurn: { id: 'ct-2', human: true } });
  t.adapter.limited(CHAT, CHAT, 'default', 'limit');
  assert.equal(t.moved.length, 1);
});

test("main's own compaction does not pick another login before it starts, and says it is silent when it starts", async () => {
  const t = setup();
  t.adapter.marks.limited({ login: true }, 'default', NOW, 60_000);
  await t.adapter.startTurn(CHAT, ref(CHAT), { text: '/compact', opts: { silent: true, compact: { args: '' } } });
  assert.equal(t.moved.length, 0, 'no preflight move');
  assert.equal(t.events.find((e: any) => e.kind === 'turnStarted')?.silent, true);
  t.events.length = 0;
  await t.adapter.startTurn(CHAT, ref(CHAT), { text: 'a message', opts: {} });
  assert.equal(t.events.find((e: any) => e.kind === 'turnStarted')?.silent, undefined);
  // the person's own message is moved off the login that is out
  assert.equal(t.moved.length, 1);
});
