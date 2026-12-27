// Chat snooze as main keeps it (electron/session/chatSnooze.cjs): refusals, the wake rules, the clock across a sleep or a restart, and the usage limit a chat's last turn ended on (electron/session/chatLimit.cjs).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeClock } from './support/ports/clock';

const require = createRequire(import.meta.url);
const { ChatSnooze, LOOK_MS } = require('../electron/session/chatSnooze.cjs');
const { ChatsStore } = require('../electron/platform/chats.cjs');
const { attachChatLimit } = require('../electron/session/chatLimit.cjs');
const { ControllerFailures } = require('../electron/session/turnFailures.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');

const HOUR = 3_600_000;
let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

/** A chat store as main's: records with meta, and patchMeta that merges keys and says whether it changed. */
function store(ids: Record<string, any> = {}) {
  const records = new Map<string, { meta: any }>(
    Object.entries(ids).map(([id, meta]) => [id, { meta: { snooze: null, limited: null, archived: null, ...meta } }]),
  );
  const patches: [string, any][] = [];
  const deleted = new Set<string>();
  return {
    records,
    patches,
    deleted,
    isDeleted: (id: string) => deleted.has(id),
    patchMeta(id: string, patch: Record<string, unknown>) {
      const rec = records.get(id);
      if (!rec) return false;
      patches.push([id, patch]);
      const before = JSON.stringify(rec.meta);
      rec.meta = { ...rec.meta, ...patch };
      return JSON.stringify(rec.meta) !== before;
    },
  };
}

function rig(ids: Record<string, any>, start = 1_000_000) {
  const clock = fakeClock(start);
  restore = () => installClock(null);
  installClock(clock);
  const chats = store(ids);
  const waiting = new Set<string>();
  const snooze = new ChatSnooze({ chats, waiting: (id: string) => waiting.has(id) });
  return { clock, chats, waiting, snooze, meta: (id: string) => chats.records.get(id)!.meta.snooze };
}

test('a snooze keeps the chat out until its time, then it is back and marked until opened', () => {
  const r = rig({ a: {} });
  assert.deepEqual(r.snooze.snooze('a', r.clock.now() + HOUR), { ok: true, until: r.clock.now() + HOUR });
  assert.equal(r.snooze.isSnoozed('a'), true);
  assert.deepEqual(r.meta('a'), { until: 1_000_000 + HOUR, at: 1_000_000, back: null });
  r.clock.advance(HOUR - 1);
  assert.equal(r.snooze.isSnoozed('a'), true);
  r.clock.advance(LOOK_MS);
  assert.equal(r.snooze.isSnoozed('a'), false);
  assert.equal(r.meta('a').back, 'time');
  assert.equal(r.meta('a').until, null);
  // opening it ends the mark; a second open has nothing to clear
  assert.equal(r.snooze.opened('a'), true);
  assert.equal(r.meta('a'), null);
  assert.equal(r.snooze.opened('a'), false);
});

test('a snooze is refused for a past time, a gone or archived chat, and a chat waiting on the person', () => {
  const r = rig({ a: {}, old: { archived: 5 }, gone: {} });
  assert.deepEqual(r.snooze.snooze('a', r.clock.now()), { ok: false, reason: 'time' });
  assert.deepEqual(r.snooze.snooze('a', 'soon'), { ok: false, reason: 'time' });
  assert.deepEqual(r.snooze.snooze('nobody', r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  assert.deepEqual(r.snooze.snooze('old', r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  r.chats.deleted.add('gone');
  assert.deepEqual(r.snooze.snooze('gone', r.clock.now() + HOUR), { ok: false, reason: 'gone' });
  r.waiting.add('a');
  assert.deepEqual(r.snooze.snooze('a', r.clock.now() + HOUR), { ok: false, reason: 'waiting' });
  assert.equal(r.chats.patches.length, 0);
});

test('an approval, a question or a failure wakes a snoozed chat early; a chat that is not snoozed is left alone', () => {
  const r = rig({ a: {}, b: {}, c: {}, d: {} });
  for (const id of ['a', 'b', 'c']) r.snooze.snooze(id, r.clock.now() + HOUR);
  assert.equal(r.snooze.wake('a', 'approval'), true);
  assert.equal(r.snooze.wake('b', 'question'), true);
  assert.equal(r.snooze.wake('c', 'failed'), true);
  assert.deepEqual(
    ['a', 'b', 'c'].map((id) => r.meta(id).back),
    ['approval', 'question', 'failed'],
  );
  assert.equal(r.snooze.wake('d', 'failed'), false);
  assert.equal(r.meta('d'), null);
  // already back: a second wake changes nothing
  assert.equal(r.snooze.wake('a', 'failed'), false);
  assert.equal(r.meta('a').back, 'approval');
  // the early wake leaves no timer behind
  assert.equal(r.clock.pending, 0);
});

test('Bring back clears a snooze or a back mark, and opening leaves a chat that is still snoozed alone', () => {
  const r = rig({ a: {} });
  r.snooze.snooze('a', r.clock.now() + HOUR);
  assert.equal(r.snooze.opened('a'), false);
  assert.equal(r.snooze.isSnoozed('a'), true);
  assert.equal(r.snooze.clear('a'), true);
  assert.equal(r.meta('a'), null);
  assert.equal(r.snooze.clear('a'), false);
  assert.equal(r.clock.pending, 0);
});

test('a time that passed while the app was closed or the Mac slept wakes at the next look', () => {
  const clock = fakeClock(5_000_000);
  restore = () => installClock(null);
  installClock(clock);
  // saved snoozes: one long past, one ahead, one already back
  const chats = store({
    past: { snooze: { until: 4_000_000, at: 1 } },
    ahead: { snooze: { until: 9_000_000, at: 1 } },
    back: { snooze: { until: null, at: 1, back: 'failed' } },
    fresh: {},
  });
  const snooze = new ChatSnooze({ chats });
  // with no waiting check given, nothing is taken to wait on the person
  assert.equal(snooze.snooze('fresh', 7_000_000).ok, true);
  assert.equal(chats.records.get('past')!.meta.snooze.back, 'time');
  assert.equal(snooze.isSnoozed('ahead'), true);
  assert.equal(chats.records.get('back')!.meta.snooze.back, 'failed');
  // the Mac sleeps past the time: the timer is late, and the next check (a window focusing, the timer) wakes it
  snooze.now = () => 9_500_000;
  snooze.check();
  assert.equal(chats.records.get('ahead')!.meta.snooze.back, 'time');
  snooze.stop();
});

test('one timer waits for the soonest snooze and looks at the clock at least every few minutes', () => {
  const r = rig({ a: {}, b: {} });
  r.snooze.snooze('a', r.clock.now() + 3 * HOUR);
  r.snooze.snooze('b', r.clock.now() + 10 * 60_000);
  assert.equal(r.clock.pending, 1);
  r.clock.advance(10 * 60_000);
  assert.equal(r.meta('b').back, 'time');
  assert.equal(r.snooze.isSnoozed('a'), true);
  // the one left is looked at again, never more than LOOK_MS away
  assert.equal(r.clock.pending, 1);
  r.clock.advance(3 * HOUR);
  assert.equal(r.meta('a').back, 'time');
  assert.equal(r.clock.pending, 0);
});

test('a chat that cannot be woken does not make the timer spin', () => {
  const r = rig({ a: {} });
  r.snooze.snooze('a', r.clock.now() + 2000);
  // the store refuses the write (a record it cannot save)
  r.chats.patchMeta = () => false;
  r.clock.advance(2000);
  // the timer is still armed, a second out at the soonest, not zero
  assert.equal(r.clock.pending, 1);
  r.clock.advance(999);
  assert.equal(r.clock.pending, 1);
  r.snooze.stop();
  assert.equal(r.clock.pending, 0);
});

test('a wake that throws is noted and the other chats still wake', () => {
  const r = rig({ a: {}, b: {} });
  r.snooze.snooze('a', r.clock.now() + 1000);
  r.snooze.snooze('b', r.clock.now() + 1000);
  const patch = r.chats.patchMeta.bind(r.chats);
  r.chats.patchMeta = (id: string, p: any) => {
    if (id === 'a' && p.snooze?.back) throw new Error('disk full');
    return patch(id, p);
  };
  r.clock.advance(1000 + LOOK_MS);
  assert.equal(r.meta('b').back, 'time');
  assert.equal(r.snooze.isSnoozed('a'), true);
  r.snooze.stop();
});

test('main makes the record of a chat that has none, and says so when the store refuses a write', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'snooze-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // a record a newer version wrote: read-only to this one
  const chats = new ChatsStore(dir);
  const newer = { id: 'newer', schemaVersion: 999, meta: {}, segments: [{ kind: 'codex', nativeId: 'newer' }] };
  writeFileSync(chats.file('newer'), JSON.stringify(newer));
  chats.load();
  const snooze = new ChatSnooze({ chats });
  const until = Date.now() + HOUR;
  // a terminal session nothing has pinned or written to
  assert.equal(chats.records.has('acp:terminal'), false);
  assert.deepEqual(snooze.snooze('acp:terminal', until), { ok: true, until });
  assert.equal(chats.records.get('acp:terminal')!.meta.snooze.until, until);
  assert.deepEqual(snooze.snooze('newer', until), { ok: false, reason: 'gone' });
  // Bring back that cannot be saved is a failure the window hears
  chats.patchMeta = () => false;
  assert.throws(() => snooze.clear('acp:terminal'), /could not be saved/);
  snooze.stop();
});

test('a chat in front of the person comes back unmarked, and a back mark goes once the chat is on screen', () => {
  const r = rig({ a: {}, b: {} });
  const seen = new Set(['a']);
  r.snooze.seen = (id: string) => seen.has(id);
  r.snooze.snooze('a', r.clock.now() + 1000);
  r.snooze.snooze('b', r.clock.now() + 1000);
  r.clock.advance(1000);
  assert.equal(r.meta('a'), null);
  assert.equal(r.meta('b').back, 'time');
  seen.add('b');
  r.snooze.check();
  assert.equal(r.meta('b'), null);
});

test('a session that needs the person brings back the chats above it; its failure does not', () => {
  const r = rig({ top: {}, mid: {}, low: {} });
  const parents: Record<string, string> = { low: 'mid', mid: 'top', top: 'low' };
  r.snooze.parentOf = (id: string) => parents[id] ?? null;
  r.snooze.snooze('top', r.clock.now() + HOUR);
  assert.equal(r.snooze.wake('low', 'failed'), false);
  assert.equal(r.snooze.isSnoozed('top'), true);
  // links that loop end the walk
  assert.equal(r.snooze.wake('low', 'question'), true);
  assert.equal(r.meta('top').back, 'question');
  r.snooze.stop();
});

/* ---------------------------------------------------------------- usage limit */

/** The controller as the harnesses drive it: Codex and ACP turns report a limit through onLimit, any failure through onFailure. */
class FakeController extends ControllerFailures {
  kinds = new Map<string, string>();
  onLimit(_chatId: string, _info?: unknown) {}
  onFinished(_e: unknown) {}
  ref(chatId: string) {
    return { kind: this.kinds.get(chatId) ?? 'codex' };
  }
}

function limitRig(resets: Record<string, number | null> = {}) {
  const clock = fakeClock(2_000_000);
  restore = () => installClock(null);
  installClock(clock);
  const chats = store({ a: {}, b: {} });
  const controller = new FakeController();
  let open = true;
  attachChatLimit({ controller, chats: () => (open ? chats : null), resetAt: (id: string) => resets[id] ?? null });
  return { clock, chats, controller, close: () => (open = false), limited: (id: string) => chats.records.get(id)!.meta.limited };
}

test('a Codex turn that ended on its usage limit marks the chat limited with the time the harness named', () => {
  const r = limitRig();
  r.controller.codexTurnReported('a', { status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded', message: 'You hit your limit' } });
  assert.deepEqual(r.limited('a'), { at: 2_000_000, resetsAt: null });
  r.controller.onLimit('a', { resetsAt: 2_000_000 + 2 * HOUR });
  assert.deepEqual(r.limited('a'), { at: 2_000_000, resetsAt: 2_000_000 + 2 * HOUR });
  // the same limit reported again keeps the time it was first hit
  r.clock.advance(60_000);
  r.controller.onLimit('a', { resetsAt: 2_000_000 + 2 * HOUR });
  assert.deepEqual(r.limited('a'), { at: 2_000_000, resetsAt: 2_000_000 + 2 * HOUR });
  assert.equal(r.limited('b'), null);
});

test('an ACP prompt that ended on its limit, and a Claude Code failure worded as one, mark the chat too, with the registry reset when the turn gave none', () => {
  const r = limitRig({ a: 2_000_000 + HOUR, b: null });
  r.controller.acpTurnReported('a', { resetsAt: 2_000_000 + 5 * HOUR }, { status: 'failed' }, { stopReason: 'refusal' });
  assert.equal(r.limited('a').resetsAt, 2_000_000 + 5 * HOUR);
  r.controller.onFailure('b', { signal: 'rate_limit', message: "You've hit your limit · resets 5pm" });
  assert.deepEqual(r.limited('b'), { at: 2_000_000, resetsAt: null });
  // no time from the turn: the registry's reset for the chat's harness
  r.controller.onLimit('a', undefined);
  assert.equal(r.limited('a').resetsAt, 2_000_000 + HOUR);
});

test('a failure that is not a usage limit changes nothing, and a reset that cannot be read leaves the time unknown', () => {
  const clock = fakeClock(1);
  restore = () => installClock(null);
  installClock(clock);
  const chats = store({ a: {} });
  const controller = new FakeController();
  attachChatLimit({
    controller,
    chats: () => chats,
    resetAt: () => {
      throw new Error('no such chat');
    },
  });
  controller.onFailure('a', { message: 'Something else broke' });
  assert.equal(chats.records.get('a')!.meta.limited, null);
  controller.onLimit('a', { resetsAt: 0 });
  assert.deepEqual(chats.records.get('a')!.meta.limited, { at: 1, resetsAt: null });
});

test('the chat is limited no more once it starts work again or a turn completes', () => {
  const r = limitRig();
  r.controller.onLimit('a', { resetsAt: 2_000_000 + HOUR });
  r.controller.onFinished({ chatId: 'a', completed: true, reported: false });
  assert.notEqual(r.limited('a'), null);
  r.controller.onFinished({ chatId: 'a', completed: true, reported: true });
  assert.equal(r.limited('a'), null);
  r.controller.onLimit('b', { resetsAt: 2_000_000 + HOUR });
  r.controller.onStarting({ chatId: 'b', item: {} });
  assert.equal(r.limited('b'), null);
  // starting a chat that was not limited writes nothing
  const writes = r.chats.patches.length;
  r.controller.onStarting({ chatId: 'b', item: {} });
  assert.equal(r.chats.patches.length, writes);
});

test('a store that is not open yet, or one that refuses the write, costs only the mark', () => {
  const r = limitRig();
  r.close();
  r.controller.onLimit('a', { resetsAt: 5 });
  assert.equal(r.limited('a'), null);
  r.controller.onStarting({ chatId: 'a', item: {} });
  const clock = fakeClock(1);
  installClock(clock);
  const chats = store({ a: {} });
  chats.patchMeta = () => {
    throw new Error('read-only');
  };
  const controller = new FakeController();
  attachChatLimit({ controller, chats: () => chats, resetAt: () => null });
  controller.onLimit('a', { resetsAt: 5 });
});
