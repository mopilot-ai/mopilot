// How momo.routineCards is wired in main (#6243, electron/app/momoBackground.cjs): the flag is read live (platform/flags.cjs
// isEnabled) at the moment each routine's result is told, and the note is written through the same chat store and
// broadcast every window hears a chat change on, exactly as a nudge note is (electron/app/momoNudges.cjs). Off, a run's
// result still reaches MoMo's main chat as a message (tests/momoBackground.test.ts already covers that path).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { world } from './support/momoAppWorld.ts';

const require = createRequire(import.meta.url);
const { initFlags } = require('../electron/platform/flags.cjs');
const { setMomoContextProvider } = require('../electron/momo/contract/context.cjs');
const { whileResetting } = require('../electron/momo/stores.cjs');
const { ChatsStore } = require('../electron/platform/chats.cjs');
const { withChatNotes } = require('../shared/chatNotes.mjs');
const { rowsOf } = require('../electron/capabilities/browser/chromePanelLive.cjs');

/** Flips `momo.routineCards` for the current process; call `.stop()` when done. */
const withFlag = (on: boolean) =>
  initFlags({ file: '/dev/null', url: null, channel: () => 'stable', version: '0.0.0', override: { 'momo.routineCards': on } });

const momoChat = (w: any, id: string, meta: any) =>
  w.chats.commit({ id, segments: [{ kind: 'claude', nativeId: id, start: 0, count: null }], meta });

const done = async (w: any) => {
  await w.m.close();
  setMomoContextProvider(null);
};

/** A world with MoMo’s main chat made and a routine with a run of its own open, ready to end (as momoBackground.test.ts). */
async function runningRoutine(o: { paused?: boolean } = {}) {
  const w = world({ allowed: true, prefs: { momo: { brain: { main: { harness: 'claude' } }, paused: o.paused === true } } });
  const main = (await w.call('momoChat:mainChat')).value.chatId;
  const routine = await w.m.routineStore.add(
    { name: 'Bills', prompt: 'Check bills', rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' },
    { approved: true },
  );
  momoChat(w, 'run-1', { momo: 'routine', routineId: routine.id });
  await w.m.routines.begin({ chatId: 'run-1', taskId: routine.id, kind: 'momo-routine', due: 0 });
  w.ran.length = 0;
  return { w, main, routine };
}

test('the flag on: a finished run writes one note in the main chat, sends no message, starts no model turn', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due: rent and power.' });
    assert.deepEqual(w.ran, [], 'no message: no model turn');
    const notes = w.chats.record(main).meta.notes ?? [];
    assert.equal(notes.length, 1);
    assert.equal(notes[0].kind, 'routine');
    assert.deepEqual(notes[0].routine, { name: 'Bills', completed: true, chatId: 'run-1', reason: null });
    assert.match(notes[0].text, /Two bills are due: rent and power\./);
    assert.ok(w.broadcasts.some(([c, p]: any) => c === 'chats:changed' && p.id === main));
    assert.deepEqual(w.live.archived, ['run-1'], 'the run’s chat is still archived once its result is told');
    assert.ok(
      w.live.notifier.shown.some(([kind, , opts]: any) => kind === 'momo' && opts.status === 'needs'),
      'a routine’s note is "MoMo needs you" too: unread and pushed, by the user’s notification setting, exactly as a nudge',
    );
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the flag on, a run that didn’t start: the note says why, not completed, and is written once', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    await w.m.routines.failed({ id: 'momo.x', name: 'Bills' }, new Error('The harness could not start.'));
    assert.deepEqual(w.ran, []);
    const notes = w.chats.record(main).meta.notes ?? [];
    assert.equal(notes.length, 1);
    assert.deepEqual(
      notes[0].routine,
      { name: 'Bills', completed: false, chatId: null, reason: null },
      'a run that never got a chat: no run to open, and not a source problem either',
    );
    assert.match(notes[0].text, /The harness could not start\./);
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the flag on: Pause and a Reset under way, and MoMo off, hold the note too, exactly as the message path (tests/momoBackground.test.ts)', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine({ paused: true });
    const fail = () => w.m.routines.failed({ id: 'momo.x', name: 'Bills' }, new Error('x'));
    await fail();
    assert.deepEqual(w.chats.record(main).meta.notes ?? [], [], 'paused');
    w.prefs = { ...w.prefs, momo: { ...w.prefs.momo, paused: false } };
    await whileResetting(fail);
    assert.deepEqual(w.chats.record(main).meta.notes ?? [], [], 'resetting');
    w.allowed = false;
    await fail();
    assert.deepEqual(w.chats.record(main).meta.notes ?? [], [], 'MoMo off');
    assert.deepEqual(w.ran, [], 'never a message either');
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the note survives a restart (a fresh ChatsStore on the same folder), and a window puts it back with withChatNotes', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due.' });
    const before = w.chats.record(main).meta.notes;
    await done(w);
    const reopened = new ChatsStore(path.join(w.root, 'threads'), { legacyMirror: false });
    const after = reopened.record(main).meta.notes;
    assert.deepEqual(after, before);
    const turns = withChatNotes([{ id: 't1', items: [] }], after);
    const item = turns[0].items.find((it: any) => it.kind === 'routine');
    assert.deepEqual(item.routine, { name: 'Bills', completed: true, chatId: 'run-1', reason: null });
    assert.match(item.text, /Two bills are due\./);
  } finally {
    flags.stop();
  }
});

test('the flag off: unchanged, a finished run still sends a message (no note), as before this flag', async () => {
  const flags = withFlag(false);
  try {
    const { w, main } = await runningRoutine();
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due.' });
    assert.equal(w.ran.length, 1);
    assert.equal(w.ran[0][0], main);
    assert.deepEqual(w.chats.record(main).meta.notes ?? [], []);
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the flag on, but a paired phone has not said it can render one (electron/remote/service.cjs phoneCardSupport, #6243 review): the message path, exactly as the flag off', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    // momoActivity.cjs also reads live.chromePanel.service.phones.size: keep that shape, even empty, alongside the stub
    w.live.chromePanel = { service: { phoneCardSupport: () => false, phones: new Map() } };
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due.' });
    assert.equal(w.ran.length, 1, 'held back for a phone that does not support the card: a message, not a note');
    assert.equal(w.ran[0][0], main);
    assert.deepEqual(w.chats.record(main).meta.notes ?? [], []);
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the flag on, no live.chromePanel at all (the capability has not loaded yet) or every paired phone supports it: the note path is not held back', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    // live.chromePanel is undefined in this world: cardsOn must not throw or default to holding the note back
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due.' });
    assert.deepEqual(w.ran, []);
    assert.equal((w.chats.record(main).meta.notes ?? []).length, 1);
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the flag on, the chat has a last known turn (electron/session/goalOutcomeNotes.cjs, wired by harnessTaps.cjs): the note carries it as turnId', async () => {
  const flags = withFlag(true);
  try {
    const { w, main } = await runningRoutine();
    w.live.lastTurnOf = (chatId: string) => (chatId === main ? 'turn-main-7' : null);
    await w.live.controller.onFinished({ chatId: 'run-1', completed: true, text: 'Two bills are due.' });
    const notes = w.chats.record(main).meta.notes ?? [];
    assert.equal(notes[0].turnId, 'turn-main-7');
    await done(w);
  } finally {
    flags.stop();
  }
});

test('the Chrome panel / phone translator (chromePanelLive.cjs rowsOf) shows a routine note; one with no routine field or no text is not shown', () => {
  const { rows } = rowsOf([
    {
      items: [
        {
          type: 'statusNote',
          id: 'routine-1',
          kind: 'routine',
          text: 'Two bills are due.',
          routine: { name: 'Bills', completed: true, chatId: 'run-1', reason: null },
        },
        { type: 'statusNote', id: 'routine-2', kind: 'routine', text: '', routine: { name: 'Bills', completed: false } },
        { type: 'statusNote', id: 'routine-3', kind: 'routine', text: 'No routine field' },
      ],
    },
  ]);
  assert.deepEqual(rows, [
    { role: 'note', text: 'Two bills are due.', routine: { name: 'Bills', completed: true, chatId: 'run-1', reason: null } },
  ]);
});
