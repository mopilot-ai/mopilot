// The answer being made on a question card outlives the page it is made on: the chat left and opened again, or opened from the quick review, goes on where you were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, inputText } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { RequestCard } = await at('components/RequestCard');
const { ChatCards } = await at('components/ChatCards');
const { forgetCardAnswers, KEPT_CARDS } = await at('cardAnswers');

const card = (id: number, rev = 1) => ({
  id,
  rev,
  title: 'Questions',
  questions: [
    { id: 'where', question: 'Where?', options: [{ label: 'Per item' }, { label: 'At the end' }] },
    { id: 'extra', question: 'Anything else?', isOther: true },
  ],
  schema: { properties: { note: { type: 'string' } } },
  choices: [{ key: 'send', label: 'Send answers' }],
});
/** One look at a card, closed again by `leave`. */
async function open(what: unknown, took = true) {
  const sent: unknown[] = [];
  const answer = async (_key: string, values: unknown) => (sent.push(values), took);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(createElement(RequestCard, { ...(what as object), answer })));
  return {
    sent,
    words: () => host.textContent ?? '',
    typed: () => [...host.querySelectorAll('input, textarea')].map((field) => (field as HTMLInputElement).value),
    leave: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const begun = async (what: unknown) => {
  const first = await open(what);
  await click('At the end');
  await click('Next');
  await inputText('Something else', 'only the checkout');
  await inputText('note', 'soon');
  await first.leave();
};

test('left at the second question, a card opens there again with the pick, the words and the form as they were', async () => {
  forgetCardAnswers();
  await begun({ card: card(1), chatId: 'c1' });
  const again = await open({ card: card(1), chatId: 'c1' });
  assert.match(again.words(), /2 of 2/);
  assert.deepEqual(again.typed(), ['only the checkout', 'soon']);
  await click('Send answers');
  assert.deepEqual(again.sent, [{ note: 'soon', where: ['At the end'], extra: ['only the checkout'] }]);
  await again.leave();
  const after = await open({ card: card(1), chatId: 'c1' });
  assert.match(after.words(), /1 of 2/, 'an answer the computer took is not kept');
  await after.leave();
});

test('an answer the computer did not take is still there; another chat, a card asked anew and a card without a chat start fresh', async () => {
  forgetCardAnswers();
  await begun({ card: card(1), chatId: 'c1' });
  const refused = await open({ card: card(1), chatId: 'c1' }, false);
  await click('Send answers');
  await refused.leave();
  for (const [what, position] of [
    [{ card: card(1), chatId: 'c1' }, /2 of 2/],
    [{ card: card(1), chatId: 'c2' }, /1 of 2/],
    [{ card: card(1, 2), chatId: 'c1' }, /1 of 2/],
    [{ card: card(1) }, /1 of 2/],
  ] as const) {
    const look = await open(what);
    assert.match(look.words(), position);
    await look.leave();
  }
  await begun({ card: card(1) });
  const alone = await open({ card: card(1) });
  assert.match(alone.words(), /1 of 2/, 'nothing is kept without a chat to keep it for');
  await alone.leave();
});

test('Skip on the last question sends the others and lets its words go, also when the computer does not take the answer', async () => {
  forgetCardAnswers();
  await begun({ card: card(1), chatId: 'c1' });
  const look = await open({ card: card(1), chatId: 'c1' }, false);
  await click('Skip');
  assert.deepEqual(look.sent, [{ note: 'soon', where: ['At the end'] }]);
  await look.leave();
  const again = await open({ card: card(1), chatId: 'c1' });
  assert.match(again.words(), /2 of 2/);
  assert.deepEqual(again.typed(), ['', 'soon']);
  await again.leave();
});

test('a machine’s card has no revision: asked something else under the same id it starts fresh, also while it is on the screen', async () => {
  forgetCardAnswers();
  const other = { ...card(1, 0), questions: [{ id: 'where', question: 'Which file?', isOther: true }, card(1).questions[1]] };
  await begun({ card: card(1, 0), chatId: 'c1' });
  const look = await open({ card: other, chatId: 'c1' });
  assert.match(look.words(), /Which file\?/);
  await look.leave();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const show = (now: unknown) =>
    act(async () => root.render(createElement(RequestCard, { card: now as never, chatId: 'c1', answer: async () => true })));
  await show(card(1, 0));
  assert.match(host.textContent!, /2 of 2/);
  await show(other);
  assert.match(host.textContent!, /1 of 2/);
  await click('Next');
  assert.match(host.textContent!, /2 of 2/, 'and goes on from there');
  await show(card(1, 0));
  assert.match(host.textContent!, /2 of 2/);
  assert.equal((host.querySelector('input') as HTMLInputElement).value, 'only the checkout', 'the first one’s answer is still its own');
  await act(async () => root.unmount());
  host.remove();
});

test('the chat hands its own name to its cards; twenty cards are kept, and a sign-out forgets them all', async () => {
  forgetCardAnswers();
  await begun({ card: card(1), chatId: 'c1' });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const cards = { shown: [card(1)], settled: {}, receipts: {}, closedPlans: [], isOpenPlan: () => false, answerCard: async () => true };
  await act(async () => root.render(createElement(ChatCards, { cards, chatId: 'c1' })));
  assert.match(host.textContent!, /2 of 2/);
  await act(async () => root.unmount());
  host.remove();
  for (let i = 2; i <= KEPT_CARDS + 1; i++) await begun({ card: card(i), chatId: 'c1' });
  const position = async (id: number) => {
    const look = await open({ card: card(id), chatId: 'c1' });
    const words = look.words();
    await look.leave();
    return words.match(/\d of 2/)?.[0];
  };
  assert.deepEqual([await position(1), await position(2)], ['1 of 2', '2 of 2'], 'the oldest one went');
  forgetCardAnswers();
  assert.equal(await position(2), '1 of 2');
});
