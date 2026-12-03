// src/harness/effortBar.ts: the effort bar's stops on Claude Code and Codex: a model's levels, and the several-agents
// choice kept apart after them (Codex's Ultra as an effort, Claude Code's ultracode as its session's switch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  barEfforts,
  chatUltracode,
  effortLevels,
  firstTierBar,
  ULTRA,
  ULTRACODE_NAME,
  ultracodeBlocked,
  ultracodeOnChip,
  ultraZone,
} from '../src/harness/effortBar.ts';

const VERSION = 'This Claude Code version changed how ultracode works · Update MoPilot';
const MODEL = "This model can't run ultracode";

function bar(over: Record<string, unknown>) {
  const log: unknown[][] = [];
  const b = firstTierBar({
    h: 'claude',
    efforts: ['low', 'high'],
    effort: 'high',
    ultracode: null,
    select: (e: string) => log.push(['select', e]),
    setUltracode: (on: boolean) => log.push(['ultracode', on]),
    ...over,
  } as Parameters<typeof firstTierBar>[0]);
  return { ...b, log };
}

test('ultracode belongs to a Claude Code chat, and names itself on the button only there', () => {
  const state = { on: true, available: true, probe: 'ok' as const };
  assert.equal(chatUltracode('claude', 'claude', 'c', state), state);
  assert.equal(chatUltracode('codex', 'codex', 'c', state), null);
  // a switch to Claude Code waiting: the chat is not on it yet
  assert.equal(chatUltracode('claude', 'codex', 'c', state), null);
  // a new chat has no session to read it from
  assert.equal(chatUltracode('claude', 'claude', null, state), null);
  assert.equal(ultracodeOnChip('claude', false, null, true), true);
  assert.equal(ultracodeOnChip('claude', true, null, true), false);
  assert.equal(ultracodeOnChip('claude', false, 'opencode', true), false);
  assert.equal(ultracodeOnChip('codex', false, null, true), false);
  assert.equal(ultracodeOnChip('claude', false, null, false), false);
});

test('ultracode is blocked by a session that can’t be asked, else by a model that can’t run it', () => {
  assert.equal(ultracodeBlocked({ probe: 'ok', available: true }), undefined);
  assert.equal(ultracodeBlocked({ probe: 'ok', available: false }), MODEL);
  for (const probe of ['missing', 'failed'] as const) {
    assert.equal(ultracodeBlocked({ probe, available: true }), VERSION);
    assert.equal(ultracodeBlocked({ probe, available: false }), VERSION);
  }
});

test('the visible-stops setting hides levels but never Ultra or the level in effect', () => {
  assert.deepEqual(barEfforts('codex', ['low', 'high', 'ultra'], 'low', ['low']), ['low', 'ultra']);
  assert.deepEqual(barEfforts('codex', ['low', 'high', 'ultra'], 'high', []), ['high', 'ultra']);
  assert.deepEqual(barEfforts('codex', ['low', 'high'], 'low', null), ['low', 'high']);
  // the setting is Codex's: Claude Code's levels are never filtered
  assert.deepEqual(barEfforts('claude', ['low', 'high'], 'high', ['low']), ['low', 'high']);
});

test('several agents is no level: the levels leave Ultra out, and it is the zone after them where the model lists it', () => {
  assert.deepEqual(effortLevels(['low', 'high', 'ultra']), ['low', 'high']);
  assert.deepEqual(effortLevels(['low']), ['low']);
  assert.deepEqual(effortLevels([]), []);
  assert.equal(
    ultraZone(['low', 'high'], 'high', () => {}),
    undefined,
  );
  const picked: string[] = [];
  const off = ultraZone(['low', 'ultra'], 'low', (e) => picked.push(e))!;
  assert.deepEqual([off.label, off.on, off.disabled], ['Ultra', false, undefined]);
  off.onPick();
  assert.deepEqual(picked, [ULTRA]);
  assert.equal(ultraZone(['low', 'ultra'], 'ultra', () => {})!.on, true);
  assert.equal(ultraZone(['low', 'ultra'], null, () => {})!.on, false);
});

test('Codex: Ultra takes the level’s place, so the zone picks that effort and a level picked replaces it', () => {
  const plain = bar({ h: 'codex' });
  assert.deepEqual(plain.levels, ['low', 'high']);
  assert.equal(plain.after, undefined);
  plain.onEffort('low');
  assert.deepEqual(plain.log, [['select', 'low']]);

  // a Claude session's ultracode means nothing to a Codex model
  const ultra = bar({
    h: 'codex',
    efforts: ['low', 'high', 'ultra'],
    effort: 'ultra',
    ultracode: { on: true, available: true, probe: 'ok' },
  });
  assert.deepEqual(ultra.levels, ['low', 'high']);
  assert.deepEqual([ultra.after!.label, ultra.after!.on], ['Ultra', true]);
  ultra.after!.onPick();
  ultra.onEffort('high');
  assert.deepEqual(ultra.log, [
    ['select', 'ultra'],
    ['select', 'high'],
  ]);
});

test('Claude Code: no session’s ultracode yet, no zone; a level picked is only that', () => {
  const b = bar({});
  assert.deepEqual(b.levels, ['low', 'high']);
  assert.equal(b.after, undefined);
  b.onEffort('low');
  assert.deepEqual(b.log, [['select', 'low']]);
});

test('Claude Code: ultracode rests on the bar’s end; turning it on keeps the level, and a level picked turns it off first', () => {
  const off = bar({ ultracode: { on: false, available: true, probe: 'ok' } });
  assert.deepEqual([off.after!.label, off.after!.on, off.after!.disabled], [ULTRACODE_NAME, false, undefined]);
  off.after!.onPick();
  // off: a level picked changes only the level
  off.onEffort('low');
  assert.deepEqual(off.log, [
    ['ultracode', true],
    ['select', 'low'],
  ]);

  const on = bar({ ultracode: { on: true, available: true, probe: 'ok' } });
  assert.equal(on.after!.on, true);
  // the level it runs on is a pick again, and still leaves ultracode
  on.onEffort('high');
  assert.deepEqual(on.log, [
    ['ultracode', false],
    ['select', 'high'],
  ]);
});

test('Claude Code: ultracode that can’t be turned on says why; one already on is never greyed out, so it can be left', () => {
  assert.equal(bar({ ultracode: { on: false, available: false, probe: 'ok' } }).after!.disabled, MODEL);
  assert.equal(bar({ ultracode: { on: false, available: true, probe: 'missing' } }).after!.disabled, VERSION);
  assert.equal(bar({ ultracode: { on: true, available: false, probe: 'failed' } }).after!.disabled, undefined);
});
