// The line a goal leaves in its chat when it ends while running (shared/goalOutcome.mjs, electron/session/goalOutcomeNotes.cjs,
// fed by electron/app/harnessTaps.cjs): achieved, impossible, stopped by an error or paused at a limit, on Codex and
// Claude Code alike, written once by main, after the turn it ended in, and never for a pause the user asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { withChatNotes } from '../shared/chatNotes.mjs';
import { goalDurationText, goalFacts, goalOutcomeText, goalTokensText } from '../shared/goalOutcome.mjs';
import type { ChatGoal } from '../shared/model/store';

const require = createRequire(import.meta.url);
const { GoalOutcomeNotes } = require('../electron/session/goalOutcomeNotes.cjs');

const codex: ChatGoal = {
  threadId: 'th-1',
  objective: 'npm test passes',
  status: 'active',
  tokenBudget: null,
  tokensUsed: 0,
  timeUsedSeconds: 0,
  createdAt: 100,
  updatedAt: 100,
};
const claude = (patch: Partial<ChatGoal> = {}): ChatGoal => ({
  ...codex,
  claude: { iterations: 3, lastReason: null, limit: null },
  ...patch,
});

test('durations and token counts read short', () => {
  assert.deepEqual([0, 35, 60, 610, 3600, 7500, -4, 59.6].map(goalDurationText), ['0s', '35s', '1m', '10m 10s', '1h', '2h 5m', '0s', '1m']);
  assert.deepEqual([980, 1500, 340_000, 999_400, 999_600, 1_200_000, 15_000_000, 250_000_000].map(goalTokensText), [
    '980',
    '1.5k',
    '340k',
    '999k',
    '1M',
    '1.2M',
    '15M',
    '250M',
  ]);
});

test("a goal's facts: time, checks and tokens, each only when it has one", () => {
  assert.deepEqual(goalFacts(codex), []);
  assert.deepEqual(goalFacts({ ...codex, timeUsedSeconds: 2530, tokensUsed: 1_200_000 }), ['42m 10s', '1.2M tokens']);
  assert.deepEqual(goalFacts(claude({ claude: { iterations: 1, lastReason: null, limit: null } })), ['1 check']);
  assert.deepEqual(goalFacts(claude()), ['3 checks']);
});

test('the line for each way a running goal ends, on either harness', () => {
  const ended = (next: ChatGoal) => goalOutcomeText(codex, next);
  assert.equal(
    ended({ ...codex, status: 'complete', timeUsedSeconds: 2530, tokensUsed: 1_200_000 }),
    'Goal achieved · 42m 10s · 1.2M tokens',
  );
  assert.equal(ended(claude({ status: 'complete', timeUsedSeconds: 61 })), 'Goal achieved · 1m 1s · 3 checks');
  assert.equal(
    ended(claude({ status: 'stopped', stopReason: { kind: 'impossible', detail: 'the API is gone' } })),
    "Goal can't be met: the API is gone · 3 checks",
  );
  assert.equal(ended(claude({ status: 'stopped', stopReason: { kind: 'impossible', detail: null } })), "Goal can't be met · 3 checks");
  // a goal the CLI dropped after an error: its own warning line already says so in the chat
  assert.equal(ended(claude({ status: 'stopped', stopReason: { kind: 'error', detail: 'context limit' } })), null);
  assert.equal(ended(claude({ status: 'stopped' })), 'Goal stopped before it was met · 3 checks');
  assert.equal(ended({ ...codex, status: 'blocked' }), 'Goal blocked');
  assert.equal(ended({ ...codex, status: 'budgetLimited', tokensUsed: 2_000_000 }), 'Goal paused · Token budget reached · 2M tokens');
  assert.equal(ended(claude({ status: 'budgetLimited' })), "Goal paused at MoPilot's round limit · 3 checks");
  assert.equal(ended({ ...codex, status: 'usageLimited' }), 'Goal paused · Usage limit reached');
});

test('no line for a pause the user asked for, a set, a clear, or a goal that was not running', () => {
  assert.equal(goalOutcomeText(codex, { ...codex, status: 'paused' }), null);
  assert.equal(goalOutcomeText(codex, { ...codex, objective: 'another', createdAt: 200 }), null);
  assert.equal(goalOutcomeText(codex, null), null);
  assert.equal(goalOutcomeText(codex, undefined), null);
  assert.equal(goalOutcomeText(null, { ...codex, status: 'complete' }), null);
  assert.equal(goalOutcomeText(undefined, { ...codex, status: 'complete' }), null);
  assert.equal(goalOutcomeText({ ...codex, status: 'paused' }, { ...codex, status: 'complete' }), null);
});

function setup({ refuse = false, known = true } = {}) {
  const records = new Map<string, any>(known ? [['chat-1', { meta: {} }]] : []);
  const changed: string[] = [];
  const notes = new GoalOutcomeNotes({
    chats: {
      record: (id: string) => records.get(id),
      patchMeta: (id: string, patch: object) => {
        if (refuse) return false;
        const rec = records.get(id);
        rec.meta = { ...rec.meta, ...patch };
        return true;
      },
    },
    changed: (id: string) => changed.push(id),
    now: () => 9_000,
  });
  const saved = () => records.get('chat-1')?.meta.notes ?? [];
  return { notes, records, changed, saved };
}

test('main writes the line once, after the turn the goal ended in, and every window is told', () => {
  const { notes, changed, saved } = setup();
  notes.observe('chat-1', { turn: 'running', activeTurn: { id: 'ct-t1', human: true } });
  notes.observe('chat-1', { goal: codex });
  notes.observe('chat-1', { turn: 'idle', activeTurn: null });
  const done = { ...codex, status: 'complete' as const, timeUsedSeconds: 125, updatedAt: 300 };
  notes.observe('chat-1', { goal: done });
  assert.deepEqual(saved(), [
    { id: 'goal-100-300-complete', kind: 'goal', text: 'Goal achieved · 2m 5s', turnId: 'ct-t1', turn: Number.MAX_SAFE_INTEGER, at: 9_000 },
  ]);
  assert.deepEqual(changed, ['chat-1']);
  // the same end reported again changes nothing; a clear, a later goal and its pause are not an end
  notes.observe('chat-1', { goal: done });
  notes.observe('chat-1', { goal: null });
  notes.observe('chat-1', { goal: { ...codex, createdAt: 400 } });
  notes.observe('chat-1', { goal: { ...codex, createdAt: 400, status: 'paused' } });
  notes.observe('chat-1', { plan: true });
  assert.equal(saved().length, 1);
  // the note stays with its turn when later turns come, and reads as a goal status line
  const turns = [
    { id: 'h-t1', startedAt: 1, items: [] },
    { id: 'h-t2', startedAt: 20, items: [] },
  ];
  assert.deepEqual(
    withChatNotes(turns, saved()).map((t: any) => t.items.map((i: any) => [i.type, i.kind, i.text])),
    [[['statusNote', 'goal', 'Goal achieved · 2m 5s']], []],
  );
});

test('a note already in the chat, a chat main does not keep, a refused write, or a turnless chat', () => {
  const kept = setup();
  kept.records.get('chat-1').meta.notes = [{ id: 'goal-100-300-complete', kind: 'goal', text: 'old' }];
  kept.notes.observe('chat-1', { goal: codex });
  kept.notes.observe('chat-1', { goal: { ...codex, status: 'complete', updatedAt: 300 } });
  assert.equal(kept.saved().length, 1);
  assert.deepEqual(kept.changed, []);

  const unknown = setup({ known: false });
  unknown.notes.observe('chat-1', { goal: codex });
  unknown.notes.observe('chat-1', { goal: { ...codex, status: 'blocked' } });
  assert.deepEqual(unknown.changed, []);

  const refused = setup({ refuse: true });
  refused.notes.observe('chat-1', { goal: codex });
  refused.notes.observe('chat-1', { goal: { ...codex, status: 'blocked' } });
  assert.deepEqual(refused.changed, []);

  // no turn seen yet: the note goes after the chat's latest turn
  const fresh = setup();
  fresh.notes.observe('chat-1', { goal: claude() });
  fresh.notes.observe('chat-1', { goal: claude({ status: 'stopped', updatedAt: 150 }) });
  assert.equal(fresh.saved()[0].turnId, null);
  assert.equal(fresh.saved()[0].text, 'Goal stopped before it was met · 3 checks');
  // a patch with no chat or no keys is ignored
  fresh.notes.observe('', { goal: null });
  fresh.notes.observe('chat-1', null);
  assert.equal(fresh.saved().length, 1);
});

test("Codex's own goal reports write the line with no window open; a window's report of the same end adds none", () => {
  const { notes, saved, changed } = setup();
  const chatOf = (threadId: string) => (threadId === 'th-1' ? 'chat-1' : threadId);
  notes.codexMessage({ method: 'thread/goal/updated', params: { threadId: 'th-1', goal: codex } }, chatOf);
  const done = { ...codex, status: 'complete' as const, updatedAt: 300, timeUsedSeconds: 90 };
  notes.codexMessage({ method: 'thread/goal/updated', params: { threadId: 'th-1', goal: done } }, chatOf);
  assert.deepEqual(
    saved().map((n: any) => n.text),
    ['Goal achieved · 1m 30s'],
  );
  // the window reports the same end through its session patch
  notes.observe('chat-1', { goal: done });
  assert.equal(saved().length, 1);
  // a clear, an update with no goal, other messages and a message with no thread say nothing
  notes.codexMessage({ method: 'thread/goal/cleared', params: { threadId: 'th-1' } }, chatOf);
  notes.codexMessage({ method: 'thread/goal/updated', params: { threadId: 'th-1' } }, chatOf);
  notes.codexMessage({ method: 'turn/started', params: { threadId: 'th-1' } }, chatOf);
  notes.codexMessage({ method: 'thread/goal/updated', params: {} }, chatOf);
  notes.codexMessage({}, chatOf);
  assert.equal(saved().length, 1);
  assert.deepEqual(changed, ['chat-1']);
});

test("main's harness taps feed every session patch to the goal lines; one that throws costs nothing", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { openHarnessTaps } = require('../electron/app/harnessTaps.cjs');
  const { clearIgnored, recentIgnored } = require('../electron/ignored.cjs');
  clearIgnored();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goal-taps-'));
  try {
    const rec: any = { meta: {} };
    let broken = false;
    const chats = {
      // as ChatStore: record() makes a record for any id, get() answers only for a chat the app keeps
      record: (id: string) => (id === 'chat-1' ? rec : { meta: {} }),
      get: (id: string) => (id === 'chat-1' ? { id, notes: rec.meta.notes } : null),
      patchMeta: (_id: string, patch: object) => {
        if (broken) throw new Error('disk full');
        return (rec.meta = { ...rec.meta, ...patch }), true;
      },
    };
    const sent: any[] = [];
    const taps = openHarnessTaps({
      app: { getPath: () => dir },
      readState: () => ({ prefs: {} }),
      claude: { observe: () => {}, ledgerAccount: () => null, turnApi: { control: async () => null } },
      live: { chats },
      broadcastAll: (channel: string, payload: any) => sent.push([channel, payload.id, payload.chat.notes.length]),
      chatOf: (id: string) => id,
    });
    // a routine's note (electron/momo/routineCardNote.cjs) reads this through the same taps, by chat id
    taps.onSessionPatch({ chatId: 'chat-1', rev: 0, patch: { activeTurn: { id: 'h-turn-1' } } });
    assert.equal(taps.lastTurnOf('chat-1'), 'h-turn-1');
    assert.equal(taps.lastTurnOf('chat-2'), null, 'a chat that never had a turn');
    taps.onSessionPatch({ chatId: 'chat-1', rev: 1, patch: { goal: codex } });
    taps.onSessionPatch({ chatId: 'chat-1', rev: 2, patch: { goal: { ...codex, status: 'complete', updatedAt: 200 } } });
    assert.deepEqual(sent, [['chats:changed', 'chat-1', 1]]);
    // Codex's own reports reach the same lines through the app-server messages; a chat the app doesn't keep gets none
    taps.ledger.codex.message = () => {};
    taps.context.service.codexMessage = () => {};
    for (const threadId of ['chat-1', 'imported']) {
      taps.codexMessage({ method: 'thread/goal/updated', params: { threadId, goal: { ...codex, createdAt: 250 } } });
      taps.codexMessage({ method: 'thread/goal/updated', params: { threadId, goal: { ...codex, createdAt: 250, status: 'blocked' } } });
    }
    assert.deepEqual(sent, [
      ['chats:changed', 'chat-1', 1],
      ['chats:changed', 'chat-1', 2],
    ]);
    broken = true;
    taps.onSessionPatch({ chatId: 'chat-1', rev: 3, patch: { goal: { ...codex, createdAt: 300 } } });
    assert.doesNotThrow(() =>
      taps.onSessionPatch({ chatId: 'chat-1', rev: 4, patch: { goal: { ...codex, createdAt: 300, status: 'blocked' } } }),
    );
    assert.ok(recentIgnored().some((e: any) => /goal/.test(JSON.stringify(e))));
    taps.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lastTurnOf: the last non-null activeTurn id a chat saw, kept even after activeTurn clears to null (electron/app/harnessTaps.cjs exposes this for a routine’s note)', () => {
  const notes = new GoalOutcomeNotes({ chats: { record: () => undefined, patchMeta: () => true }, changed: () => undefined });
  assert.equal(notes.lastTurnOf('chat-1'), null, 'nothing seen yet');
  notes.observe('chat-1', { activeTurn: { id: 'h-aaa' } });
  assert.equal(notes.lastTurnOf('chat-1'), 'h-aaa');
  // the turn ends: activeTurn clears to null, but the id already seen is kept, not overwritten
  notes.observe('chat-1', { activeTurn: null });
  assert.equal(notes.lastTurnOf('chat-1'), 'h-aaa');
  notes.observe('chat-1', { activeTurn: { id: 'h-bbb' } });
  assert.equal(notes.lastTurnOf('chat-1'), 'h-bbb');
  // another chat's turns never leak into this one's
  assert.equal(notes.lastTurnOf('chat-2'), null);
});
