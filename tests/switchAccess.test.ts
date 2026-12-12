// The access decision of a switch (shared/switchAccess.mjs): each state of the A1 sheet, its words, and what a tap resolves to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessRank, autoAccess, isAccessHeld, resolveAccess, switchAccess } from '../shared/switchAccess.mjs';
import { acpModeControl, anchoredRows } from '../shared/acpMode.mjs';

const ROWS = [
  { id: 'a', permission: 'default' },
  { id: 'f', permission: 'full-access' },
];
const base = { label: 'Gemini', fromLabel: 'Claude Code' };

test('rank: Plan ranks with Read-only, and a mode that is no row has none', () => {
  assert.equal(accessRank('plan'), 0);
  assert.equal(accessRank('read-only'), 0);
  assert.equal(accessRank('full-access'), 3);
  assert.equal(accessRank('acceptEdits'), null);
  assert.equal(accessRank(null), null);
});

test("a chat on no known row (an agent's own unanchored mode, or not known yet) reads as Ask, never a free pass", () => {
  const d = switchAccess({ ...base, from: null, rows: ROWS });
  assert.deepEqual([d.kind, (d as any).line], ['carry', 'Access stays Ask']);
  assert.deepEqual(resolveAccess(d, undefined), { go: true, id: 'a', permission: 'default' });
  // an agent's own mode id (e.g. cursor's "agent") is just as unknown as null: same floor, not the target's own default
  const sameFromAgentMode = switchAccess({ ...base, from: 'agent', rows: ROWS });
  assert.deepEqual(sameFromAgentMode, d);
  // reading it as Ask still asks before Full access carries, never granting it with no tap
  const widen = switchAccess({ ...base, from: null, rows: [{ id: 'f', permission: 'full-access' }] });
  assert.equal(widen.kind, 'blocked');
});

test('an equal row carries with one line, a lower one says where it came from', () => {
  const same = switchAccess({ ...base, from: 'default', rows: ROWS });
  assert.deepEqual([same.kind, (same as any).line, (same as any).note], ['carry', 'Access stays Ask', null]);
  const lower = switchAccess({ ...base, from: 'auto-review', rows: ROWS });
  assert.equal((lower as any).line, 'Access Ask (was Approve for me)');
  assert.equal((lower as any).note, "Approve for me isn't on Gemini; using Ask");
  assert.deepEqual(resolveAccess(lower, undefined), { go: true, id: 'a', permission: 'default' });
});

test('Plan stays Plan, falls to Read-only where that exists, else blocks naming why', () => {
  const kept = switchAccess({ ...base, from: 'plan', rows: ROWS, planId: 'plan' });
  assert.equal((kept as any).line, 'Plan stays on');
  assert.deepEqual(resolveAccess(kept, undefined), { go: true, id: 'plan', permission: 'plan' });
  const ro = switchAccess({ ...base, from: 'plan', rows: [{ id: 'r', permission: 'read-only' }, ...ROWS] });
  assert.equal((ro as any).note, 'Gemini has no plan mode; using Read-only');
  const blocked = switchAccess({ ...base, from: 'plan', rows: ROWS });
  assert.equal(blocked.kind, 'blocked');
  assert.equal((blocked as any).say, 'Gemini has no plan mode. This chat is Plan now.');
  assert.deepEqual(
    (blocked as any).choices.map((c: any) => c.label),
    ['Stay on Claude Code', 'Switch, and ask before each edit'],
  );
});

test('no row at or below the level blocks; the default and an unknown tap stay, the named tap goes', () => {
  const d = switchAccess({ ...base, from: 'read-only', rows: ROWS });
  assert.equal(d.kind, 'blocked');
  assert.equal((d as any).say, 'Gemini has no Read-only mode or safer. This chat is Read-only now.');
  assert.equal(resolveAccess(d, undefined).go, false);
  assert.equal(resolveAccess(d, 'stay').go, false);
  assert.equal(resolveAccess(d, 'allow-full-access').go, false);
  assert.deepEqual(resolveAccess(d, 'allow-default'), { go: true, id: 'a', permission: 'default' });
});

test('Full access asks, offering the same level or the next lower row', () => {
  const d = switchAccess({ ...base, from: 'full-access', rows: ROWS });
  assert.equal(d.kind, 'ask');
  assert.deepEqual(
    (d as any).choices.map((c: any) => [c.id, c.label]),
    [
      ['stay', 'Stay on Claude Code'],
      ['allow-full-access', 'Switch, and keep Full access'],
      ['allow-default', 'Switch, and ask before each edit'],
    ],
  );
  assert.deepEqual(resolveAccess(d, 'allow-default'), { go: true, id: 'a', permission: 'default' });
  const only = switchAccess({ ...base, from: 'full-access', rows: [ROWS[1]] });
  assert.equal((only as any).choices.length, 2);
});

test('a target with no mode to set offers only its own rules, or names the level its own mode truly lands on', () => {
  const d = switchAccess({ ...base, from: 'default', rows: [] });
  assert.equal(d.kind, 'blocked');
  assert.equal((d as any).choices[1].label, 'Switch; Gemini uses its own access rules');
  assert.deepEqual(resolveAccess(d, 'allow-own-rules'), { go: true, id: null, permission: null });
  // its own mode is known to be no safer than Ask (#6336 A1 review): named, not a generic "its own rules"
  const named = switchAccess({ ...base, from: 'default', rows: [], landing: { permission: 'auto-review' } });
  assert.equal((named as any).choices[1].label, 'Switch; Gemini will let it run safe actions on its own');
  assert.deepEqual(resolveAccess(named, 'allow-own-auto-review'), { go: true, id: null, permission: 'auto-review' });
  // a stale tap for the old generic choice no longer resolves once the decision is known to carry a real name
  assert.equal(resolveAccess(named, 'allow-own-rules').go, false);
});

test("a config-option mode control (opencode, kimi) feeds anchoredRows real rows too, not just session/set_mode's", () => {
  // opencode's own shape: its mode is a select config option, not session/set_mode (shared/acpMode.mjs's acpModeControl)
  const catalog = {
    modes: null,
    configOptions: [
      {
        id: 'mode',
        name: 'mode',
        category: 'mode',
        type: 'select',
        currentValue: 'mopilot-ask',
        options: [
          { value: 'build', name: 'build' },
          { value: 'plan', name: 'plan' },
          { value: 'mopilot-ask', name: 'mopilot-ask' },
          { value: 'mopilot-full', name: 'mopilot-full' },
        ],
      },
    ],
  };
  const anchors = { plan: 'readOnly', build: 'ask', 'mopilot-ask': 'ask', 'mopilot-full': 'full' };
  const control = acpModeControl(catalog);
  assert.equal(control?.via, 'config');
  const rows = anchoredRows(control?.options ?? [], anchors, ['build']);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['plan', 'mopilot-ask', 'mopilot-full'],
  );
  assert.ok(
    rows.some((r) => r.permission === 'full-access'),
    'a config-option harness still offers its Full access row',
  );
});

test('autoAccess (#6336 A1 review, should-fix 6): an auto switch carries a lowered row on its own, and holds rather than widen', () => {
  const carry = switchAccess({ ...base, from: 'default', rows: ROWS });
  assert.deepEqual(autoAccess(carry), { go: true, id: 'a', permission: 'default', held: false });
  const plan = switchAccess({ ...base, from: 'plan', rows: ROWS, planId: 'plan' });
  assert.deepEqual(autoAccess(plan), { go: true, id: 'plan', permission: 'plan', held: false });
  // an "ask" decision (full access carrying to a target that also offers it) auto-resolves to the lower row, never the risky one
  const ask = switchAccess({ ...base, from: 'full-access', rows: ROWS });
  assert.equal(ask.kind, 'ask');
  assert.deepEqual(autoAccess(ask), { go: true, id: 'a', permission: 'default', held: false });
  // no lower row at all on the target: nothing safe to pick, so it holds rather than silently keep Full access
  const askNoLower = switchAccess({ ...base, from: 'full-access', rows: [ROWS[1]] });
  assert.deepEqual(autoAccess(askNoLower), { go: false, id: null, permission: null, held: true });
  // "blocked" always holds: every one of its choices would widen
  const blocked = switchAccess({ ...base, from: 'read-only', rows: ROWS });
  assert.equal(blocked.kind, 'blocked');
  assert.deepEqual(autoAccess(blocked), { go: false, id: null, permission: null, held: true });
});

test("isAccessHeld (#6336 A1 review, should-fix 6): fallbackMoves.cjs reads an auto switch's held refusal off its own words", () => {
  assert.equal(isAccessHeld("Couldn't move to Codex: it has no Ask mode or safer."), true);
  assert.equal(
    isAccessHeld('Codex has no Ask mode or safer. This chat is Ask now. Staying on Claude Code.'),
    false,
    'a manual refusal, not an auto one',
  );
  assert.equal(isAccessHeld('spawn codex ENOENT'), false);
  assert.equal(isAccessHeld(undefined), false);
});
