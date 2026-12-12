// A MoMo routine's result as a note (#6243, electron/momo/routineReport.cjs, electron/momo/routineCardNote.cjs): behind
// the `momo.routineCards` flag, the reporter writes a note in MoMo's main chat (the nudges' own mechanism) instead of
// sending a message, so nothing starts a model turn; flag off (or the Host, which passes neither `cardsOn` nor
// `writeNote`) keeps today's message path byte for byte. The note travels like a nudge note: shared/chatNotes.mjs
// carries its `routine` field into the statusNote item, the Chrome panel / phone translator
// (electron/capabilities/browser/chromePanelLive.cjs) keeps it, and electron/momo/contract/context.cjs puts its
// recent results (electron/momo/routineCardNote.cjs recentRoutineResults) into the model's turn context
// (shared/momoContext.mjs) so it can still answer about one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRoutineReporter, reportText } = require('../electron/momo/routineReport.cjs');
const {
  routineNote,
  writeRoutineNote,
  slugOf,
  recentRoutineResults,
  RECENT_MS,
  RECENT_MAX,
} = require('../electron/momo/routineCardNote.cjs');
const { withChatNotes } = require('../shared/chatNotes.mjs');
const { momoBlock, ROUTINES_NOTE } = require('../shared/momoContext.mjs');
const { memoryContextProvider } = require('../electron/momo/contract/context.cjs');

const NOW = Date.UTC(2030, 2, 20, 12);

function rig(
  o: {
    allowed?: boolean;
    held?: boolean;
    main?: string | null;
    cardsOn?: boolean;
    withWriteNote?: boolean;
    lastTurnOf?: (chatId: string) => string | null;
  } = {},
) {
  const state = { allowed: o.allowed ?? true, held: o.held ?? false, main: o.main === undefined ? 'main-1' : o.main };
  const sent: any[] = [];
  const shown: any[] = [];
  const notes: Record<string, any[]> = {};
  const broadcasts: any[] = [];
  const report = createRoutineReporter({
    allowed: () => state.allowed,
    held: () => state.held,
    mainChatId: async () => state.main,
    send: async (chatId: string, item: any) => void sent.push([chatId, item]),
    authored: (chatId: string, text: string, show: any) => (shown.push([chatId, text, show]), { kind: 'authored', chatId, text, show }),
    cardsOn: o.cardsOn === undefined ? undefined : () => o.cardsOn,
    writeNote:
      o.withWriteNote === false
        ? undefined
        : (chatId: string, note: any) => {
            (notes[chatId] ??= []).push(note);
            broadcasts.push(['chats:changed', { id: chatId }]);
            return true;
          },
    lastTurnOf: o.lastTurnOf,
    now: () => NOW,
  });
  return { report, state, sent, shown, notes, broadcasts };
}

/** `routineNote`'s id without its random suffix, for an exact match on the rest. */
const ROUTINE_ID = /^routine-\d+-[a-z0-9-]+-[a-z0-9]{6}$/;

test('the flag on: the reporter writes exactly one note, never sends, and reports it told', async () => {
  const r = rig({ cardsOn: true });
  const told = await r.report({ name: 'Inbox sweep', completed: true, text: 'Two replies need you: Ana and Raj.' });
  assert.equal(told, true);
  assert.deepEqual(r.sent, [], 'no message: no model turn');
  assert.deepEqual(r.shown, [], 'no authored card either');
  assert.equal(r.notes['main-1'].length, 1);
  const note = r.notes['main-1'][0];
  assert.match(note.id, ROUTINE_ID);
  assert.deepEqual(
    { ...note, id: undefined },
    {
      id: undefined,
      kind: 'routine',
      text: 'Two replies need you: Ana and Raj.',
      turnId: null,
      turn: Number.MAX_SAFE_INTEGER,
      at: NOW,
      routine: { name: 'Inbox sweep', completed: true, chatId: null, reason: null },
    },
  );
  assert.ok(r.broadcasts.some(([c, p]: any) => c === 'chats:changed' && p.id === 'main-1'));
});

test('two notes reported in the same millisecond never collide: the random suffix tells their ids apart', async () => {
  const r = rig({ cardsOn: true });
  await r.report({ name: 'Inbox sweep', completed: true, text: 'a' });
  await r.report({ name: 'Inbox sweep', completed: true, text: 'b' });
  const [a, b] = r.notes['main-1'];
  assert.notEqual(a.id, b.id);
});

test('the flag on, a run that didn’t finish: the note still names the routine and why, not completed', async () => {
  const r = rig({ cardsOn: true });
  await r.report({ name: 'Inbox sweep', completed: false, text: 'The run took too long, so it was stopped.' });
  assert.deepEqual(r.notes['main-1'][0].routine, { name: 'Inbox sweep', completed: false, chatId: null, reason: null });
  assert.equal(r.notes['main-1'][0].text, 'The run took too long, so it was stopped.');
});

test('a run’s own chat and why it didn’t finish travel into the note, read back by the card', async () => {
  const r = rig({ cardsOn: true });
  await r.report({ name: 'Inbox sweep', completed: true, text: 'Done.', chatId: 'run-7' });
  assert.deepEqual(r.notes['main-1'][0].routine, { name: 'Inbox sweep', completed: true, chatId: 'run-7', reason: null });
  const r2 = rig({ cardsOn: true });
  await r2.report({ name: 'Files check', completed: false, text: 'Files isn’t connected.', reason: 'blocked' });
  assert.deepEqual(r2.notes['main-1'][0].routine, { name: 'Files check', completed: false, chatId: null, reason: 'blocked' });
});

test('the chat’s last known turn (lastTurnOf) becomes the note’s turnId, so it never needs a whole-history read to place', async () => {
  const { notesNeedWholeHistory } = require('../shared/chatNotes.mjs');
  const r = rig({ cardsOn: true, lastTurnOf: (chatId: string) => (chatId === 'main-1' ? 'h-abc123' : null) });
  await r.report({ name: 'Inbox sweep', completed: true, text: 'Done.' });
  assert.equal(r.notes['main-1'][0].turnId, 'h-abc123');
  assert.equal(notesNeedWholeHistory(r.notes['main-1']), false, 'a note with a real turnId never forces the whole-history path');
  // no lastTurnOf at all (the Host, or a chat with no turn yet): turnId stays null, same as before this
  const none = rig({ cardsOn: true });
  await none.report({ name: 'Inbox sweep', completed: true, text: 'Done.' });
  assert.equal(none.notes['main-1'][0].turnId, null);
  assert.equal(notesNeedWholeHistory(none.notes['main-1']), true);
});

test('the flag off still sends a message, as today, byte for byte', async () => {
  const r = rig({ cardsOn: false });
  await r.report({ name: 'Inbox sweep', completed: true, text: 'Two replies are due.' });
  assert.deepEqual(r.notes, {}, 'no note');
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0][1].text, reportText('Inbox sweep', true, 'Two replies are due.'));
});

test('without cardsOn at all (as the Host’s own call site, host/src/momoRuns.mjs, builds it), the message path is always taken', async () => {
  const r = rig();
  await r.report({ name: 'R', completed: true, text: 'x' });
  assert.deepEqual(r.notes, {});
  assert.equal(r.sent.length, 1);
});

test('cardsOn true but no writeNote (as a caller that never offers the note path) also falls back to the message path', async () => {
  const r = rig({ cardsOn: true, withWriteNote: false });
  await r.report({ name: 'R', completed: true, text: 'x' });
  assert.deepEqual(r.notes, {});
  assert.equal(r.sent.length, 1);
});

test('the flag is read live on every report: toggling it between two runs changes which path the very next run takes', async () => {
  const state = { on: false };
  const sent: any[] = [];
  const notes: any[] = [];
  const report = createRoutineReporter({
    allowed: () => true,
    held: () => false,
    mainChatId: async () => 'main-1',
    send: async (chatId: string, item: any) => void sent.push(item),
    authored: (chatId: string, text: string) => ({ text }),
    cardsOn: () => state.on,
    writeNote: (chatId: string, note: any) => (notes.push(note), true),
  });
  await report({ name: 'R', completed: true, text: 'first' });
  assert.deepEqual([sent.length, notes.length], [1, 0]);
  state.on = true;
  await report({ name: 'R', completed: true, text: 'second' });
  assert.deepEqual([sent.length, notes.length], [1, 1]);
});

test('with the flag on, nothing is written while MoMo isn’t allowed or is held, nor with no main chat; held, told once let go', async () => {
  const off = rig({ cardsOn: true, allowed: false });
  assert.equal(await off.report({ name: 'R', completed: true, text: 'x' }), false);
  const held = rig({ cardsOn: true, held: true });
  assert.equal(await held.report({ name: 'R', completed: true, text: 'x' }), false);
  const none = rig({ cardsOn: true, main: null });
  assert.equal(await none.report({ name: 'R', completed: true, text: 'x' }), false);
  for (const r of [off, held, none]) assert.deepEqual([r.sent, r.notes], [[], {}]);
  held.state.held = false;
  assert.equal(await held.report({ name: 'R', completed: true, text: 'x' }), true);
  assert.equal(held.notes['main-1'].length, 1);
});

test('writeNote refusing (patchMeta refused) is not told, with no message sent either; writeNote throwing is noted, not thrown', async () => {
  const { recentIgnored, clearIgnored } = require('../electron/ignored.cjs');
  clearIgnored();
  const refused = createRoutineReporter({
    allowed: () => true,
    held: () => false,
    mainChatId: async () => 'main-1',
    send: async () => {
      throw new Error('never called');
    },
    cardsOn: () => true,
    writeNote: () => false,
  });
  assert.equal(await refused({ name: 'R', completed: true, text: 'x' }), false);
  assert.deepEqual(recentIgnored(), [], 'a plain "not written" is not an error');
  clearIgnored();
  const throwing = createRoutineReporter({
    allowed: () => true,
    held: () => false,
    mainChatId: async () => 'main-1',
    send: async () => {
      throw new Error('never called');
    },
    cardsOn: () => true,
    writeNote: () => {
      throw new Error('the chat is gone');
    },
  });
  await assert.doesNotReject(throwing({ name: 'R', completed: true, text: 'x' }));
});

test('routineNote: a slug of the routine’s name, text unchanged, no turn id without one passed in (a cheap one, read live by the caller)', () => {
  const n = routineNote({ name: 'Déjà vu Café!', completed: true, text: 'Done.', at: NOW });
  assert.match(n.id, new RegExp(`^routine-${NOW}-deja-vu-cafe-[a-z0-9]{6}$`));
  assert.equal(n.kind, 'routine');
  assert.equal(n.turnId, null);
  assert.equal(n.turn, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(n.routine, { name: 'Déjà vu Café!', completed: true, chatId: null, reason: null });
  assert.equal(slugOf(''), 'routine');
  assert.equal(slugOf('  '), 'routine');
  assert.equal(slugOf(undefined as any), 'routine', 'no name at all: the same fallback as an empty one');
  // a nullish text (never from a real run, but routineNote coerces rather than storing "null")
  const nullText = routineNote({ name: 'Bills', completed: true, text: null as any, at: NOW });
  assert.equal(nullText.text, '');
});

test('writeRoutineNote: appends and tells every window and "MoMo needs you"; false, untouched, for a chat that is gone or whose patch failed', () => {
  const broadcasts: any[] = [];
  const needs: any[] = [];
  const chats = {
    record: (id: string) => (id === 'gone' ? undefined : { meta: { notes: [{ id: 'old' }] } }),
    patchMeta: (_id: string, patch: any) => (patch.notes.length > 1 ? true : false),
    get: (id: string) => ({ id }),
  };
  const deps = { chats, broadcastAll: (...a: any[]) => broadcasts.push(a), needsYou: (t: any) => needs.push(t) };
  const note = { id: 'n1' };
  assert.equal(writeRoutineNote(deps, 'gone', note), false, 'no chat record: never patches, broadcasts or notifies');
  assert.equal(writeRoutineNote({ ...deps, chats: { ...chats, patchMeta: () => false } }, 'c1', note), false, 'patchMeta said no change');
  assert.deepEqual(broadcasts, []);
  assert.deepEqual(needs, []);
  assert.equal(writeRoutineNote(deps, 'c1', note), true);
  assert.deepEqual(broadcasts, [['chats:changed', { id: 'c1', chat: { id: 'c1' } }]]);
  assert.deepEqual(needs, [{ kind: 'chat', chatId: 'c1' }]);
  // a chat with no meta at all (never a real notes-writing chat, but patchMeta starts it rather than throwing)
  let patched: any = null;
  const bare = {
    record: () => ({}),
    patchMeta: (_id: string, patch: any) => ((patched = patch), true),
    get: (id: string) => ({ id }),
  };
  assert.equal(writeRoutineNote({ chats: bare, broadcastAll: () => {}, needsYou: () => {} }, 'c2', note), true);
  assert.deepEqual(patched, { notes: [note] });
});

test('routineNote clips its own stored text; recentRoutineResults clips further, per note and across all of them', () => {
  const { NOTE_TEXT_MAX, CONTEXT_NOTE_MAX, CONTEXT_TOTAL_MAX } = require('../electron/momo/routineCardNote.cjs');
  const long = 'x'.repeat(NOTE_TEXT_MAX + 500);
  const n = routineNote({ name: 'Inbox sweep', completed: true, text: long, at: NOW });
  assert.equal(n.text.length, NOTE_TEXT_MAX);
  assert.ok(n.text.endsWith('…'));
  // five notes, oldest first (as meta.notes is appended), each longer than CONTEXT_NOTE_MAX
  const notes = Array.from({ length: RECENT_MAX }, (_, i) => ({
    id: `r${i}`,
    kind: 'routine',
    text: 'y'.repeat(CONTEXT_NOTE_MAX + 200),
    at: NOW - (RECENT_MAX - i),
    turnId: null,
    turn: 9,
    routine: { name: `Routine ${i}`, completed: true },
  }));
  const lines = recentRoutineResults(notes, NOW);
  for (const l of lines) assert.ok(l.length <= CONTEXT_NOTE_MAX + 60, 'each line is near its own clip, plus the date/name wrapper');
  assert.ok(
    lines.reduce((n, l) => n + l.length, 0) <= CONTEXT_TOTAL_MAX + CONTEXT_NOTE_MAX + 60,
    'the total stays near CONTEXT_TOTAL_MAX, never the full 5 * CONTEXT_NOTE_MAX',
  );
  // the newest (last written, last in the array) survives; the oldest is dropped first when the budget is tight
  assert.ok(lines.at(-1)?.includes(`Routine ${RECENT_MAX - 1}`));
  assert.ok(!lines.some((l) => l.includes('Routine 0')), 'the oldest of the five was dropped to stay under budget');
});

test('recent routine results: the chat’s routine notes of the last days, at most a few, one quoted line each', () => {
  const note = (at: number, name = 'Inbox sweep', completed = true, text = 'Done.') => ({
    id: `r${at}`,
    kind: 'routine',
    text,
    at,
    turnId: null,
    turn: 9,
    routine: { name, completed },
  });
  const notes = [
    note(NOW - RECENT_MS - 1),
    { id: 'x', kind: 'model', text: 'switched', at: NOW },
    { kind: 'routine', at: NOW },
    ...Array.from({ length: RECENT_MAX + 1 }, (_, i) => note(NOW - i - 1, `Routine ${i}`, i % 2 === 0, `Line "${i}"`)),
  ];
  const lines = recentRoutineResults(notes, NOW);
  assert.equal(lines.length, RECENT_MAX);
  assert.equal(lines.at(-1), '- 2030-03-20 11:59 UTC, "Routine 5" didn\'t finish: "Line \\"5\\""');
  assert.ok(lines.some((l) => l.includes('finished:')));
  assert.deepEqual(recentRoutineResults(undefined, NOW), []);
  assert.deepEqual(recentRoutineResults('x', NOW), []);
});

test('the block carries routine results under their own note; none, none', () => {
  const block = momoBlock({ facts: [], routines: ['- one', ' ', 7] });
  assert.ok(block.includes(`${ROUTINES_NOTE}\n- one`));
  assert.equal(momoBlock({ routines: [] }), null);
  assert.ok(!momoBlock({ facts: ['a fact'] }).includes(ROUTINES_NOTE));
});

test('the provider asks for the chat’s recent routine results; one that fails gives the turn its memory without them', () => {
  const store = { available: () => true, summary: () => ({ persona: '', aboutYou: '', facts: ['Likes tea'] }) };
  const asked: string[] = [];
  const provider = memoryContextProvider({
    store,
    allowed: () => true,
    isMomoChat: () => true,
    routines: (id: string) => (asked.push(id), ['- the sweep']),
  });
  assert.match(provider('momo-main', { query: '' }), /- the sweep/);
  assert.deepEqual(asked, ['momo-main']);
  const failing = memoryContextProvider({
    store,
    allowed: () => true,
    isMomoChat: () => true,
    routines: () => {
      throw new Error('no record');
    },
  });
  assert.doesNotThrow(() => failing('momo-main', { query: '' }));
});

test('withChatNotes carries a routine note’s `routine` field and `at` into the statusNote item, beside its text', () => {
  const n = routineNote({ name: 'Bills', completed: true, text: 'Two bills are due.', at: NOW });
  const turns = withChatNotes([{ id: 't1', items: [] }], [n]);
  const item = turns[0].items[0];
  assert.equal(item.type, 'statusNote');
  assert.equal(item.kind, 'routine');
  assert.deepEqual(item.routine, { name: 'Bills', completed: true, chatId: null, reason: null });
  assert.equal(item.text, 'Two bills are due.');
  assert.equal(item.at, NOW, 'a routine note is the one kind whose header shows a time (routineNoteHeader)');
});

test('every note-kind whitelist that accepts a nudge note also accepts a routine note', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.dirname(new URL(import.meta.url).pathname);
  const chatNotes = fs.readFileSync(path.join(dir, '../shared/chatNotes.mjs'), 'utf8');
  assert.match(chatNotes, /n\.nudge \? \{ nudge: n\.nudge \} : \{\}/, 'the nudge branch is still there to compare against');
  assert.match(
    chatNotes,
    /n\.routine \? \{ routine: n\.routine, at: n\.at \} : \{\}/,
    'a routine note keeps its `routine` field, and now `at`, too',
  );
  const panel = fs.readFileSync(path.join(dir, '../electron/capabilities/browser/chromePanelLive.cjs'), 'utf8');
  assert.match(panel, /item\.kind === 'nudge'/, 'the nudge branch is still there to compare against');
  assert.match(panel, /item\.kind === 'routine'/, 'the phone/panel translator also draws a routine note');
});
