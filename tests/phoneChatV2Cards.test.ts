// Cards on the rebuilt chat screen (plan R5): a waiting chat opens straight at its card, with no quick review first (D17), and a card that joins a chat on screen rises into place; cards there as it opens do not move. Classic keeps both as they were.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { BY_STATE } from './support/phone/home-layout';

// variable paths keep React Native's types out of the root program
const base = '../mobile/src';
const { bindChatFlag } = await import(`${base}/ui/chatFlag`);
const { MobileApp } = await import(`${base}/MobileApp`);
const { ChatCards } = await import(`${base}/components/ChatCards`);
const { cardKey } = await import(`${base}/components/RequestCard`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  bindChatFlag(() => false);
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  selectedPair: 'p',
  error: null,
};

/** Taps the waiting chat on the list and says what was asked of the computer. */
async function openWaiting() {
  const s = scripted(
    (m) => (m === 'chats.recent' ? { chats: [{ id: 'c1', title: 'Fix login', state: 'waiting', harness: 'claude' }] } : undefined),
    online,
  );
  s.runtime.start = async () => {};
  const host = await render(createElement(MobileApp, { runtime: s.runtime, homeLayout: BY_STATE }));
  const row = host.querySelector('button[aria-label="Open chat Fix login"]') as HTMLElement;
  const hint = row.getAttribute('aria-description');
  await act(async () => row.click());
  await flush();
  // the chat page is the one with the message field; the quick review has none
  return {
    hint,
    thread: !!host.querySelector('[data-testid="thread-v2"], [testid="thread-v2"]'),
    chat: !!host.querySelector('[placeholder]'),
  };
}

test('a waiting chat opens at its card on the new screen, and at the quick review on the classic one', async () => {
  const classic = await openWaiting();
  assert.equal(classic.hint, 'Opens a quick review of what it asks');
  assert.equal(classic.chat, false);
  bindChatFlag(() => true);
  const v2 = await openWaiting();
  assert.equal(v2.hint, null);
  assert.ok(v2.thread && v2.chat, 'the chat itself opens, with its composer');
});

const approval = (id: number) => ({
  id,
  rev: 1,
  title: 'Run this command?',
  detail: 'npm test',
  choices: [
    { key: 'allow', label: 'Allow once' },
    { key: 'deny', label: 'Deny', deny: true },
  ],
});
const cards = (shown: any[], extra: object = {}) => ({
  shown,
  isOpenPlan: (card: any) => card.kind === 'plan',
  closedPlans: [] as string[],
  settled: {},
  receipts: {},
  answerCard: () => undefined,
  comment: () => undefined,
  openPlan: () => undefined,
  ...extra,
});
const wrappers = (host: HTMLElement) => [...host.querySelectorAll('[data-exiting]')];
const rose = (host: HTMLElement) => wrappers(host).filter((n) => n.getAttribute('data-mounted-entering'));

test('a card that joins a chat on screen rises into place, and one there as the chat opens does not', async () => {
  bindChatFlag(() => true);
  const opening = await render(createElement(ChatCards, { cards: cards([approval(1)]) }));
  assert.equal(wrappers(opening).length, 1);
  assert.equal(rose(opening).length, 0);
  const answers: string[] = [];
  const live = await render(
    createElement(ChatCards, {
      cards: cards([approval(2)], { answerCard: (_: unknown, choice: string) => answers.push(choice) }),
      live: true,
    }),
  );
  await act(async () => ([...live.querySelectorAll('button')].find((b) => /Allow once/.test(b.textContent!)) as HTMLElement).click());
  assert.deepEqual(answers, ['allow']);
  assert.equal(rose(live).length, 1);
  assert.equal(
    wrappers(opening)
      .concat(wrappers(live))
      .filter((n) => n.getAttribute('data-layout')).length,
    0,
    'a card never glides',
  );
  assert.match(live.textContent!, /npm test/);
});

test('a card that draws nothing gets no wrapper; a card only the Mac finishes does', async () => {
  bindChatFlag(() => true);
  const plan = { id: 3, rev: 1, title: 'Plan', kind: 'plan' };
  const none = await render(createElement(ChatCards, { cards: cards([plan]), live: true }));
  assert.equal(wrappers(none).length, 0);
  const mac = await render(
    createElement(ChatCards, { cards: cards([{ id: 4, rev: 1, title: 'On the Mac', where: 'mac-only' }]), live: true }),
  );
  assert.equal(wrappers(mac).length, 1);
});

test('a plan put aside stays as its reminder, wrapped like any card', async () => {
  bindChatFlag(() => true);
  const plan = { id: 6, rev: 1, title: 'Plan', kind: 'plan' };
  const host = await render(createElement(ChatCards, { cards: cards([plan], { closedPlans: [cardKey(plan)] }), live: true }));
  assert.equal(wrappers(host).length >= 1, true);
  assert.match(host.textContent!, /Plan/i);
});

test('an answered approval keeps its receipt, with where it was answered when the computer says', async () => {
  bindChatFlag(() => true);
  const settled = { [cardKey(approval(7))]: true, [cardKey(approval(8))]: true };
  const host = await render(
    createElement(ChatCards, {
      cards: cards([approval(7), approval(8)], { settled, receipts: { [cardKey(approval(8))]: { by: 'phone', choice: 'Allow once' } } }),
      live: true,
    }),
  );
  assert.equal(wrappers(host).length, 2);
  assert.equal(host.querySelectorAll('button').length, 0, 'receipts offer nothing');
});

test('a question answered on its card goes to the chat with what was picked', async () => {
  bindChatFlag(() => true);
  const sent: unknown[] = [];
  const question = {
    id: 9,
    rev: 1,
    title: 'Pick one',
    questions: [{ id: 'q', question: 'Which?', options: [{ label: 'A' }] }],
    choices: [{ key: 'submit', label: 'Submit' }],
  };
  await render(
    createElement(ChatCards, {
      cards: cards([question], {
        answerCard: (_: unknown, choice: string, values: unknown) => (sent.push([choice, values]), Promise.resolve(true)),
      }),
      live: true,
    }),
  );
  await click('A');
  await click('Submit');
  assert.deepEqual(sent, [['submit', { q: ['A'] }]]);
});

test('classic cards are drawn without a wrapper', async () => {
  const host = await render(createElement(ChatCards, { cards: cards([approval(5)]), live: true }));
  assert.equal(wrappers(host).length, 0);
  assert.match(host.textContent!, /npm test/);
});
