// The review walk moves to the next chat by itself after the last card of a chat was answered: 0.6 s after an answer given here, 1.5 s after one given on the computer, never while a card waits, never after the sheet is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click } from './support/phone/component-kit';
import { CARD_ANSWERED } from '../shared/remote/cardAnswered.mjs';
import { mount, runtimeFor, sheet, CARD } from './support/phone/review-kit';

const tick = async (ms: number, t: any) => act(async () => t.mock.timers.tick(ms));

test('an answer given here moves the walk on after 0.6 s, not before', async (t) => {
  const r = runtimeFor({ cards: [CARD] });
  let moved = 0;
  await mount(sheet(r.runtime, { next: () => moved++ }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await click('Allow once');
  await tick(599, t);
  assert.equal(moved, 0);
  await tick(1, t);
  assert.equal(moved, 1);
  await tick(5000, t);
  assert.equal(moved, 1, 'once');
});

test('an answer given on the computer waits 1.5 s so its receipt can be read', async (t) => {
  const r = runtimeFor({
    cards: [CARD],
    answer: () => {
      throw new Error(CARD_ANSWERED);
    },
  });
  let moved = 0;
  await mount(sheet(r.runtime, { next: () => moved++ }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await click('Deny');
  await tick(1499, t);
  assert.equal(moved, 0);
  await tick(1, t);
  assert.equal(moved, 1);
});

test('a card still waiting, or no chat after this one, never moves the walk', async (t) => {
  let moved = 0;
  const waiting = runtimeFor({ cards: [CARD] });
  await mount(sheet(waiting.runtime, { next: () => moved++ }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await tick(10000, t);
  assert.equal(moved, 0, 'a card waits');
  const last = runtimeFor({ cards: [CARD] });
  await mount(sheet(last.runtime));
  await click('Allow once');
  await tick(10000, t);
  assert.equal(moved, 0, 'the last chat waits for Done');
});

test('closing the sheet before the timer ends cancels the move', async (t) => {
  const r = runtimeFor({ cards: [CARD] });
  let moved = 0;
  const m = await mount(sheet(r.runtime, { next: () => moved++ }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await click('Allow once');
  await act(async () => m.root.unmount());
  await tick(5000, t);
  assert.equal(moved, 0);
});
