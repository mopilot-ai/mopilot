// electron/session/orchestration/headroom.cjs (flag sessions.headroomHold): a new linked session waits while its harness is nearly out of usage, its card says so, and it starts once there is room; a session the user starts from its card does not wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SESSION_BACKGROUND as BACKGROUND } from './support/orchestration-harness.ts';
import './support/dom.ts';
import { waitingCaption } from '../src/lib/sideSessions.ts';
import { tick } from './support/async-scenarios.ts';
import { fakeTimers, held, low, full, out } from './support/orchestration-headroom.ts';

const require = createRequire(import.meta.url);
const { orchestrationView } = require('../electron/app/orchestration.cjs');
const { OrchestrationJournal } = require('../electron/session/orchestration/journal.cjs');
const { shortageOf, usageReader, headroomDeps, RECHECK_MS, UNREAD_MS } = require('../electron/session/orchestration/headroom.cjs');
const { settleDependants } = require('../electron/session/orchestration/dependants.cjs');

test('a session waits while its harness is nearly out of usage, says why, and starts once there is room', async () => {
  const timers = fakeTimers();
  const read: string[][] = [];
  const state = { cap: low as any, refresh: async (k: string[]) => void read.push(k) };
  const h = held(state);
  const r = await h.start('API');
  assert.equal(r.status, 'waiting');
  assert.equal(r.waits_for_usage, 'codex has 4% of its usage left');
  assert.equal(r.waits_for, undefined);
  assert.match(r.next, /starts on its own once there is room/);
  const id = r.chat_id;
  assert.equal(h.sentTo(id).length, 0);
  const listed = h.orch.list('top').sessions.find((s: any) => s.id === id);
  assert.deepEqual([listed.state, listed.waits_for, listed.waits_for_usage], ['waiting', undefined, r.waits_for_usage]);
  assert.deepEqual(orchestrationView(h.journal.data).waiting, { [id]: { after: [], held: null, usage: { left: 4 } } });
  assert.equal(waitingCaption(orchestrationView(h.journal.data), id), 'Waits for usage: 4% left');
  await assert.rejects(h.orch.message('top', { to: 'api', message: 'hi' }), (e: any) => e.code === 'session_waiting');
  // one watch is armed, however often the waiting sessions settle
  settleDependants(h.orch);
  assert.deepEqual([timers.length, timers[0].ms, timers[0].unref], [1, RECHECK_MS, 1]);
  await timers[0].fn();
  assert.deepEqual(read, [['codex']]);
  assert.equal(h.sentTo(id).length, 0, 'still low');
  assert.equal(timers.length, 2, 'watched again while it waits');
  state.cap = full;
  await timers[1].fn();
  await tick();
  const [brief] = h.sentTo(id);
  assert.match(brief[2].text, /Task:\ndo API/);
  assert.equal(h.journal.data.dependants[id], undefined);
  assert.equal(timers.length, 2, 'nothing left to watch');
});

test('out of usage until a reset: the card says so, a changed reading is recorded, and the passed reset lets it go', async () => {
  const timers = fakeTimers();
  const state = {
    cap: out as any,
    reset: 5000 as number | null,
    refresh: async () => {
      throw new Error('offline');
    },
  };
  const h = held(state);
  const r = await h.start('API');
  assert.equal(r.waits_for_usage, 'codex is at its usage limit');
  assert.equal(waitingCaption(orchestrationView(h.journal.data), r.chat_id), 'Waits for usage to reset');
  assert.equal(h.journal.data.dependants[r.chat_id].usage.until, 5000);
  state.reset = 9000;
  await timers[0].fn();
  assert.equal(h.journal.data.dependants[r.chat_id].usage.until, 9000);
  state.reset = 900;
  await timers[1].fn();
  await tick();
  assert.equal(h.sentTo(r.chat_id).length, 1, 'a failed read still settles');
});

test('room, an unknown or paid-per-use reading, the flag off and a click on the card start at once', async () => {
  fakeTimers();
  for (const state of [
    { cap: full },
    { cap: null },
    { cap: { limited: false, payPerUse: 'apiKey', fraction: null, units: null } },
    { cap: { limited: false, payPerUse: null, fraction: null, units: null } },
    { cap: low, on: false },
  ]) {
    const h = held(state);
    assert.equal((await h.start('API')).status, 'started', JSON.stringify(state));
  }
  assert.equal(shortageOf({ o: {} }, 'codex'), null);
  assert.equal(shortageOf({ o: { headroomHold: () => true, quota: () => out, now: () => 0 } }, 'codex').until, null);
  const h = held({ cap: low });
  const { task_id } = await h.start('Card', { initiation: 'own_initiative' });
  const started = await h.orch.act(task_id, 'start');
  assert.equal(started.status, 'started');
  assert.equal(h.sentTo(started.chat_id).length, 1);
});

test('one waiting for another is held for usage once that one finishes, and its brief names no itself', async () => {
  const timers = fakeTimers();
  const state = { cap: full as any };
  const h = held(state);
  const api = (await h.start('API')).chat_id;
  const ui = await h.start('UI', { after: ['api'] });
  state.cap = low;
  const brief = h.journal.child(api).driven[0];
  h.orch.finished({ chatId: api, inputToken: `pending-${brief}`, text: 'API done', completed: true });
  assert.equal(h.sentTo(ui.chat_id).length, 0);
  assert.deepEqual(orchestrationView(h.journal.data).waiting[ui.chat_id], { after: [api], held: null, usage: { left: 4 } });
  assert.equal(timers.length, 1);
  // started with both a predecessor and no room: both are said
  const docs = await h.start('Docs', { after: ['ui'] });
  assert.equal(docs.status, 'waiting');
  assert.deepEqual(docs.waits_for, ['ui']);
  assert.equal(docs.waits_for_usage, 'codex has 4% of its usage left');
  // one whose predecessor is already done waits for usage alone
  const next = await h.start('Next', { after: ['api'] });
  assert.deepEqual([next.waits_for, next.waits_for_usage], [undefined, 'codex has 4% of its usage left']);
  // what fails it is said instead, once something does
  h.records.get(api).meta.archived = 1000;
  settleDependants(h.orch);
  assert.equal(h.journal.data.dependants[next.chat_id].usage, undefined);
  assert.equal(waitingCaption(orchestrationView(h.journal.data), next.chat_id), 'Held: api is gone');
  delete h.records.get(api).meta.archived;
  state.cap = full;
  await timers[0].fn();
  await tick();
  assert.match(h.sentTo(ui.chat_id)[0][2].text, /API done/);
});

test('the wait survives a restart, and a journal keeps a session that waits for usage alone', async (t) => {
  fakeTimers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'headroom-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'orchestration.json');
  const state = { cap: low as any };
  const h = held(state, { journal: new OrchestrationJournal({ file }) });
  const { chat_id } = await h.start('API');
  const again = new OrchestrationJournal({ file });
  assert.deepEqual(again.data.dependants[chat_id].after, [chat_id]);
  assert.equal(again.data.dependants[chat_id].usage.left, 4);
});

test('a read asks a basic harness for its plan, and each signed-in subscription login of Claude Code or Codex', async () => {
  const asked: unknown[] = [];
  const live = {
    basicUsage: { refresh: async (...a: unknown[]) => void asked.push(['basic', ...a]) },
    identity: {
      instances: (family: string) => [
        { account: `${family}-a`, status: 'ok', billing: 'subscription' },
        { account: 'key', status: 'ok', billing: 'apiKey' },
        { account: 'gone', status: 'expired', billing: 'subscription' },
      ],
      driver: (family: string) => (family === 'claude' ? { usage: async (a: string) => void asked.push(['usage', a]) } : null),
    },
  };
  await usageReader(live)(['acp:kimi', 'claude', 'codex', 'nonsense']);
  const failing = {
    basicUsage: {
      refresh: async () => {
        throw new Error('offline');
      },
    },
    identity: {
      instances: () => [
        { account: 'a', status: 'ok', billing: 'subscription' },
        { account: 'b', status: 'ok', billing: 'subscription' },
      ],
      driver: () => ({
        usage: async (account: string) => {
          if (account === 'a') throw new Error('signed out');
          asked.push(['read', account]);
        },
      }),
    },
  };
  await usageReader(failing)(['acp:kimi', 'claude']);
  assert.deepEqual(asked.pop(), ['read', 'b']);
  assert.deepEqual(asked, [
    ['basic', 'kimi', 'surface'],
    ['usage', 'claude-a'],
  ]);
  await usageReader({})(['acp:kimi', 'claude']);
});

test('the app gives the flag, a spent harness’s reset and the usage read', async () => {
  let on = false;
  const spent = { account: 'a', status: 'ok', billing: 'subscription', limited: true, limitedUntil: 7000 };
  const live = { identity: { instances: () => [spent], driver: () => null } };
  const { quotaResetOf } = require('../electron/session/orchestration/autoHarness.cjs');
  const deps = headroomDeps(live, (key: string) => key === 'sessions.headroomHold' && on, quotaResetOf);
  assert.equal(deps.headroomHold(), false);
  on = true;
  assert.equal(deps.headroomHold(), true);
  assert.equal(deps.quotaReset('codex'), 7000);
  await deps.refreshUsage(['codex']);
});

test('a restart forgets the last reading: one held stays until a reading comes, its reset passes, or too long goes by', () => {
  let now = 1000;
  const orch = { o: { headroomHold: () => true, quota: () => null as any, now: () => now } };
  assert.equal(shortageOf(orch, 'claude'), null, 'a new session starts on unknown usage');
  const held = { harness: 'claude', left: 4, until: null };
  const unread = shortageOf(orch, 'claude', held);
  assert.deepEqual(unread, { ...held, unreadSince: 1000 });
  now += UNREAD_MS - 1;
  assert.deepEqual(shortageOf(orch, 'claude', unread), unread);
  orch.o.quota = () => ({ limited: false, payPerUse: null, fraction: null, units: null });
  assert.deepEqual(shortageOf(orch, 'claude', unread), unread);
  now += 1;
  assert.equal(shortageOf(orch, 'claude', unread), null);
  const out = { harness: 'claude', left: 0, until: now + 10 };
  assert.equal(shortageOf(orch, 'claude', out), out);
  now += 10;
  assert.equal(shortageOf(orch, 'claude', out), null);
});

test('a card the user clicked is not held when the agent writes its brief, nor is a hand-off', async () => {
  fakeTimers();
  const h = held({ cap: low });
  const cancelled = new AbortController();
  cancelled.abort();
  const { task_id } = await h.orch.start('top', { initiation: 'offer', title: 'Card' }, { signal: cancelled.signal });
  const reserved = await h.orch.act(task_id, 'start');
  assert.equal(reserved.status, 'briefing');
  h.userTurn();
  const briefed = await h.orch.start('top', { proposal_id: task_id, prompt: 'do it', background: BACKGROUND });
  assert.equal(briefed.status, 'started');
  const handed = await h.orch.handOff('top', { title: 'Hand', remaining_plan: 'finish it', background: BACKGROUND });
  assert.equal(handed.status, 'started', JSON.stringify(handed));
});

test('an archived session held for usage is not read for', async () => {
  const timers = fakeTimers();
  const h = held({ cap: low });
  const { chat_id } = await h.start('API');
  h.records.get(chat_id).meta.archived = 1000;
  await timers[0].fn();
  assert.equal(timers.length, 1);
});
