// How a Claude Code goal stops short in main's adapter (electron/harness/claude/adapter.cjs): the check's impossible
// verdict is final on its first read, the CLI dropping a goal after an error stops it with the cause, and Resume
// restarts a stopped goal clean. The SDK process is a fake; the session state is the real SessionStore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');

const CHAT = 'claude:s1';
const NOW = 1_000_000;
const ref = (chatId: string) => ({ kind: 'claude', id: chatId.replace(/^claude:/, ''), instance: null, key: chatId });
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const msg = (type: string, extra: any = {}) => ({ key: CHAT, kind: 'message', msg: { type, ...extra } });

function setup(goalText: string | null = null) {
  const state = new SessionStore();
  const enqueued: any[] = [];
  let reads = 0;
  const api: any = {
    isLive: () => false,
    control: async () => {},
    title: async () => 'Title',
    rename: async () => {},
    userTitle: async () => null,
    goalStatus: async () => (reads++, goalText),
    sessionCwd: () => null,
    accounts: () => ({ active: 'default', accounts: [{ id: 'default', loggedIn: true }] }),
    metered: () => false,
  };
  const adapter = new ClaudeAdapter({
    api,
    probeInfo: () => null,
    state,
    prefs: () => null,
    send: async () => ({}),
    enqueue: (chatId: string, item: any) => void enqueued.push({ chatId, item }),
    chatOf: (key: string) => key,
    ref,
    emit: () => true,
    setGoal: (chatId: string, goal: any) => state.patch(chatId, { goal }),
    moved: () => {},
    notifyLimit: () => {},
    graceMs: 0,
    resumeMs: 0,
    now: () => NOW,
  });
  return { adapter, state, enqueued, reads: () => reads };
}
const running = { status: 'active', objective: 'ship it', createdAt: 900, tokensUsed: 0, timeUsedSeconds: 0 };

test("the check's impossible verdict stops the goal with its reason, time and tokens, on the first read", async () => {
  const record = {
    type: 'goal_status',
    met: false,
    failed: true,
    condition: 'ship it',
    reason: 'no such API',
    durationMs: 42_000,
    tokens: 7_000,
  };
  const t = setup(JSON.stringify({ type: 'attachment', attachment: record }));
  t.state.patch(CHAT, { goal: running });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result'));
  await tick(50);
  const goal = t.state.get(CHAT).goal;
  assert.equal(goal.status, 'stopped');
  assert.deepEqual(goal.stopReason, { kind: 'impossible', detail: 'no such API' });
  assert.deepEqual([goal.timeUsedSeconds, goal.tokensUsed], [42, 7_000]);
  // final, like a met check: no second read after a wait
  assert.equal(t.reads(), 1);
});

test('the CLI dropping a goal after an error stops it with the cause; a later turn end leaves it so', async () => {
  const t = setup();
  t.state.patch(CHAT, { goal: running });
  t.adapter.observe(
    msg('system', {
      subtype: 'informational',
      level: 'warning',
      content: 'Goal cleared after an unrecoverable error (the context limit was reached): "ship it". Run /goal again to continue.',
    }),
  );
  const goal = t.state.get(CHAT).goal;
  assert.equal(goal.status, 'stopped');
  assert.deepEqual(goal.stopReason, { kind: 'error', detail: 'the context limit was reached' });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result'));
  await tick(50);
  assert.equal(t.state.get(CHAT).goal.stopReason.kind, 'error');
});

test('Resume restarts a stopped goal clean: set now, without the reason it stopped for', async () => {
  const t = setup();
  t.state.patch(CHAT, {
    goal: {
      ...running,
      status: 'stopped',
      stopReason: { kind: 'impossible', detail: 'no such API' },
      claude: { iterations: 4, lastReason: 'no', limit: null },
    },
  });
  await t.adapter.resumeGoal(CHAT);
  const goal = t.state.get(CHAT).goal;
  assert.equal(goal.status, 'active');
  assert.equal(goal.stopReason, undefined);
  assert.deepEqual([goal.createdAt, goal.timeUsedSeconds], [NOW / 1000, 0]);
  assert.deepEqual(goal.claude, { iterations: 0, lastReason: null, limit: null });
  assert.deepEqual(
    t.enqueued.map((e: any) => e.item.text),
    ['/goal ship it'],
  );
});
