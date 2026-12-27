// A chat that opens resets its cards and older rows before the first read: with none of them there the page is not drawn again for it, with some it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const cardsPath = '../mobile/src/remote/useCards';
const earlierPath = '../mobile/src/remote/useEarlier';
const { useCards } = await import(cardsPath);
const { useEarlier } = await import(earlierPath);

const CARD = { id: 'k1', rev: 1, kind: 'approval', title: 'Run it?', choices: [{ key: 'ok', label: 'Allow once' }] };
const answers = async () => ({ chatId: 'c', rows: [{ id: 'r1', role: 'user', text: 'older' }], more: true });

test('resetting cards and older rows that are not there draws nothing again; what is there goes', async () => {
  let draws = 0;
  let cards: any;
  let earlier: any;
  const Probe = () => {
    draws += 1;
    cards = useCards([CARD], async () => true);
    earlier = useEarlier(answers as any, 'c');
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  const opened = draws;
  await act(async () => (cards.reset(), cards.sent(), earlier.reset()));
  assert.equal(draws, opened);

  await act(async () => cards.answerCard(CARD, 'ok'));
  await act(async () => cards.closePlan(CARD));
  await act(async () => earlier.load({ shape: 'rows', items: [{ id: 'r5', role: 'user', text: 'x' }], history: [] }));
  assert.deepEqual([Object.keys(cards.settled).length, Object.keys(cards.receipts).length, cards.closedPlans.length], [1, 1, 1]);
  assert.equal(earlier.rows.length, 1);
  await act(async () => (cards.reset(), earlier.reset()));
  assert.deepEqual([cards.settled, cards.receipts, cards.closedPlans, earlier.rows], [{}, {}, [], []]);
  await act(async () => root.unmount());
});
