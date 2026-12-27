// Snooze and the attention feed, the Dock count and the notifier: a snoozed chat is listed and notified about by none of them until an approval, a question or a failure wakes it (electron/session/attentionFeed.cjs, chatSnooze.cjs, ipc/snooze.cjs, platform/notify.cjs).
import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeClock } from './support/ports/clock';

const require = createRequire(import.meta.url);
const { register: registerAttention } = require('../electron/app/ipc/attention.cjs');
const { register: registerSnooze } = require('../electron/app/ipc/snooze.cjs');
const { noticeHooks } = require('../electron/app/noticeHooks.cjs');
const { Notifier } = require('../electron/platform/notify.cjs');
const { AttentionFeed } = require('../electron/session/attentionFeed.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');

const HOUR = 3_600_000;
const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
afterEach(() => installClock(null));

const { raiseNeed, settleNeed } = require('../electron/session/needsYou.cjs');

/** The app's chat store in miniature: records with meta that patchMeta merges, as main's ChatsStore does. */
function chatStore(ids: string[]) {
  const records = new Map<string, { meta: any }>(ids.map((id) => [id, { meta: { snooze: null, archived: null } }]));
  return {
    records,
    patchMeta(id: string, patch: Record<string, unknown>) {
      const rec = records.get(id);
      if (!rec) return false;
      rec.meta = { ...rec.meta, ...patch };
      return true;
    },
  };
}

/** main's attention and snooze modules wired the way the app wires them, over fake sessions. */
function app() {
  const clock = fakeClock(10_000_000);
  installClock(clock);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-snooze-'));
  dirs.push(dir);
  const handlers = new Map<string, any>();
  const events = new Map<string, () => void>();
  const badges: number[] = [];
  const sessions = new Map<string, any>();
  const chats = chatStore(['a', 'b']);
  const live: any = {
    chats,
    controller: {
      state: { has: (id: string) => sessions.has(id), get: (id: string) => sessions.get(id) },
      chatTitle: (id: string) => id.toUpperCase(),
      viewing: () => false,
    },
    notifier: { away: () => false },
  };
  const ipcMain = { handle: (ch: string, f: any) => handlers.set(ch, f) };
  const deps = {
    app: { getPath: () => dir, setBadgeCount: (n: number) => badges.push(n), on: (e: string, f: () => void) => events.set(e, f) },
    live,
    broadcastAll: () => undefined,
  };
  registerAttention(ipcMain, deps);
  registerSnooze(ipcMain, deps);
  const patch = (chatId: string, session: any) => {
    sessions.set(chatId, { turn: 'idle', approvals: [], questions: [], ...session });
    live.attention.onSessionPatch({ chatId, patch: session });
  };
  const listed = () =>
    handlers
      .get('attention:list')({})
      .map((i: any) => `${i.chatId}:${i.kind}`);
  const snooze = (id: string, until: number) => handlers.get('snooze:set')({}, id, until);
  return { clock, handlers, events, badges, chats, live, patch, listed, snooze };
}

test('a snoozed chat is out of the feed and the Dock count, and its finished turn waits for it', () => {
  const r = app();
  r.live.attention.heard('turn', 'a', {});
  r.live.attention.heard('turn', 'b', {});
  assert.deepEqual(r.listed().sort(), ['a:finished', 'b:finished']);
  assert.deepEqual(r.snooze('a', r.clock.now() + HOUR), { ok: true, until: r.clock.now() + HOUR });
  assert.deepEqual(r.listed(), ['b:finished']);
  assert.equal(r.badges.at(-1), 1);
  // finished while snoozed: recorded, not listed, not counted
  r.live.attention.heard('goal', 'a', { status: 'complete' });
  assert.deepEqual(r.listed(), ['b:finished']);
  // Bring back: it is listed again with what it finished
  assert.equal(r.handlers.get('snooze:clear')({}, 'a'), true);
  assert.deepEqual(r.listed().sort(), ['a:finished', 'b:finished']);
  assert.equal(r.badges.at(-1), 2);
});

test('an approval, a question or a failure wakes a snoozed chat into the feed, marked back', () => {
  const r = app();
  const back = (id: string) => r.chats.records.get(id)!.meta.snooze;
  r.snooze('a', r.clock.now() + HOUR);
  r.snooze('b', r.clock.now() + HOUR);
  assert.deepEqual(r.listed(), []);
  r.patch('a', { approvals: [{ id: 1, method: 'item/commandExecution/requestApproval' }] });
  assert.equal(back('a').back, 'approval');
  assert.deepEqual(r.listed(), ['a:approval']);
  // a chat that crashes while snoozed
  r.patch('b', { turn: 'crashed', crashed: 'the harness quit' });
  assert.equal(back('b').back, 'failed');
  assert.deepEqual(r.listed().sort(), ['a:approval', 'b:failed']);
});

test('a question, a failed turn or a goal that stopped short wakes a snoozed chat', () => {
  const r = app();
  const snoozed = (id: string) => r.chats.records.get(id)!.meta.snooze;
  r.snooze('a', r.clock.now() + HOUR);
  r.patch('a', { questions: [{ status: 'pending' }] });
  assert.equal(snoozed('a').back, 'question');
  r.snooze('b', r.clock.now() + HOUR);
  r.live.attention.heard('turn', 'b', { failed: true, body: 'It failed' });
  assert.equal(snoozed('b').back, 'failed');
  r.handlers.get('snooze:clear')({}, 'b');
  r.snooze('b', r.clock.now() + HOUR);
  r.live.attention.heard('goal', 'b', { status: 'paused' });
  assert.equal(snoozed('b').back, 'failed');
});

test('a chat waiting on the person cannot be snoozed, and nothing wakes a chat that is not snoozed', () => {
  const r = app();
  r.patch('a', { approvals: [{ id: 1, method: 'item/commandExecution/requestApproval' }] });
  assert.deepEqual(r.snooze('a', r.clock.now() + HOUR), { ok: false, reason: 'waiting' });
  r.patch('b', { turn: 'crashed', crashed: 'x' });
  assert.equal(r.chats.records.get('b')!.meta.snooze, null);
  assert.deepEqual(r.handlers.get('snooze:set')({}, 42, r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  assert.deepEqual(r.handlers.get('snooze:set')({}, 'x'.repeat(300), r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  assert.equal(r.handlers.get('snooze:clear')({}, 7), false);
  assert.equal(r.handlers.get('snooze:opened')({}, ''), false);
});

test('a waiting machine chat and a waiting terminal agent wake a snoozed chat too', () => {
  const r = app();
  r.snooze('a', r.clock.now() + HOUR);
  r.live.attention.onTerminal({ chatId: 'a', status: 'waiting' });
  assert.equal(r.chats.records.get('a')!.meta.snooze.back, 'approval');
  r.chats.records.set('acp:host-claude:b', { meta: { snooze: null, archived: null } });
  r.snooze('acp:host-claude:b', r.clock.now() + HOUR);
  r.live.attention.hostRows([
    { machineId: 'm', machine: 'box', state: 'ready', rows: [{ chatId: 'claude:b', title: 'B', state: 'attention' }] },
  ]);
  assert.equal(r.chats.records.get('acp:host-claude:b')!.meta.snooze.back, 'approval');
});

test('a snooze ends by its time, by a window coming back after a sleep, and by opening the chat that came back', () => {
  const r = app();
  r.snooze('a', r.clock.now() + HOUR);
  r.clock.advance(HOUR + 5 * 60_000);
  assert.equal(r.chats.records.get('a')!.meta.snooze.back, 'time');
  assert.equal(r.handlers.get('snooze:opened')({}, 'a'), true);
  assert.equal(r.chats.records.get('a')!.meta.snooze, null);
  // the Mac slept past the time and no timer ran: the first window that focuses wakes it
  r.snooze('b', r.clock.now() + HOUR);
  const slept = r.chats.records.get('b')!.meta.snooze;
  slept.until = r.clock.now() - 1;
  r.events.get('browser-window-focus')!();
  assert.equal(r.chats.records.get('b')!.meta.snooze.back, 'time');
});

test('the notifier says nothing of a snoozed chat finishing, and still tells what needs the person', () => {
  const shown: string[] = [];
  const snoozed = new Set(['a']);
  const n = new Notifier({
    show: ({ id }: any) => (shown.push(id), { close() {} }),
    getMode: () => 'always',
    isSnoozed: (id: string) => snoozed.has(id),
  });
  assert.equal(n.notify('turn', 'a', {}), null);
  assert.equal(n.notify('scheduled', 'a', {}), null);
  assert.ok(n.notify('approval', 'a', {}));
  assert.ok(n.notify('goal', 'a', { status: 'paused' }));
  assert.ok(n.notify('turn', 'b', {}));
  assert.equal(shown.length, 3);
  // a lookup that fails counts as not snoozed
  n.isSnoozed = () => {
    throw new Error('store closed');
  };
  assert.ok(n.notify('turn', 'c', {}));
});

test('main tells the notifier which chats are snoozed from the chat records', () => {
  const live: any = {
    chats: {
      records: new Map([
        ['a', { meta: { snooze: { until: 5, at: 1 } } }],
        ['b', { meta: { snooze: { until: null, at: 1, back: 'time' } } }],
      ]),
    },
  };
  const { isSnoozed } = noticeHooks(live);
  assert.equal(isSnoozed('a'), true);
  assert.equal(isSnoozed('b'), false);
  assert.equal(isSnoozed('nobody'), false);
  assert.equal(noticeHooks({}).isSnoozed('a'), false);
});

test('the feed lists a chat again once it is not snoozed, and a wake that throws is only noted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-snooze-'));
  dirs.push(dir);
  const snoozed = new Set<string>(['a']);
  const published: number[] = [];
  const feed = new AttentionFeed({
    file: path.join(dir, 'attention.json'),
    session: () => ({ turn: 'idle', approvals: [{}], questions: [] }),
    chat: () => ({ title: 'Alpha' }),
    seen: () => false,
    snoozed: (id: string) => snoozed.has(id),
    wake: () => {
      throw new Error('store closed');
    },
    publish: (items: unknown[]) => published.push(items.length),
  });
  feed.onSessionPatch({ chatId: 'a', patch: { approvals: [{}] } });
  assert.equal(feed.list().length, 0);
  assert.equal(feed.waiting('a'), true);
  assert.equal(feed.waiting('z'), false);
  snoozed.clear();
  feed.refresh();
  assert.equal(feed.list().length, 1);
});

test('before the chat store is open nothing can be snoozed; a failed sweep at a window focus is only noted', async () => {
  const handlers = new Map<string, any>();
  const events = new Map<string, () => void>();
  const live: any = {};
  registerSnooze(
    { handle: (ch: string, f: any) => handlers.set(ch, f) },
    { app: { on: (e: string, f: () => void) => events.set(e, f) }, live, broadcastAll: () => undefined },
  );
  assert.deepEqual(handlers.get('snooze:set')({}, 'a', Date.now() + HOUR), { ok: false, reason: 'gone' });
  // the store opens later, and a chat record that cannot be written to is refused by it
  live.chats = {
    get records() {
      throw new Error('store is closing');
    },
    patchMeta: () => false,
  };
  events.get('browser-window-focus')!();
  await new Promise((r) => setImmediate(r));
});

test('a step handed to the person, or a notice that asks for them, brings a snoozed chat back; a held chat cannot be snoozed', () => {
  const r = app();
  const back = (id: string) => r.chats.records.get(id)!.meta.snooze?.back;
  r.snooze('a', r.clock.now() + HOUR);
  raiseNeed(r.live, 'a', 'mac-signin:t1', { site: 'store.example', credential: true });
  assert.equal(back('a'), 'approval');
  assert.deepEqual(r.listed(), ['a:handoff']);
  assert.deepEqual(r.snooze('a', r.clock.now() + HOUR), { ok: false, reason: 'waiting' });
  settleNeed(r.live, 'a', 'mac-signin:t1');
  // computer use waiting for an OK, an offer of a new session
  for (const kind of ['auth', 'approval']) {
    r.snooze('b', r.clock.now() + HOUR);
    r.live.attention.heard(kind, 'b', { title: 'needs your OK' });
    assert.equal(back('b'), 'approval', kind);
  }
  // a notice that asks for nothing leaves it snoozed
  r.snooze('b', r.clock.now() + HOUR);
  r.live.attention.heard('computer', 'b', {});
  assert.equal(r.chats.records.get('b')!.meta.snooze.until, r.clock.now() + HOUR);
});

test('main reads who started a session and what is on screen: a session asking wakes its parent, a chat in view is not marked', () => {
  const r = app();
  const links: Record<string, any> = { b: { parentId: 'a', detached: false }, c: { parentId: 'a', detached: true } };
  r.live.orchestrator = { journal: { child: (id: string) => links[id] ?? null } };
  r.snooze('a', r.clock.now() + HOUR);
  r.patch('c', { approvals: [{ id: 1 }] });
  assert.equal(r.live.snooze.isSnoozed('a'), true);
  r.patch('b', { approvals: [{ id: 2 }] });
  assert.equal(r.chats.records.get('a')!.meta.snooze.back, 'approval');
  r.live.controller.viewing = () => true;
  r.snooze('a', r.clock.now() + 1000);
  r.clock.advance(1000);
  assert.equal(r.chats.records.get('a')!.meta.snooze, null);
  // on screen with the Mac idle is not in front of anyone
  r.live.notifier.away = () => true;
  r.snooze('a', r.clock.now() + 1000);
  r.clock.advance(1000);
  assert.equal(r.chats.records.get('a')!.meta.snooze.back, 'time');
});

test('a chat that was deleted cannot be snoozed', () => {
  const r = app();
  r.live.chats.isDeleted = (id: string) => id === 'a';
  assert.deepEqual(r.snooze('a', r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  assert.equal(r.snooze('b', r.clock.now() + HOUR).ok, true);
});
