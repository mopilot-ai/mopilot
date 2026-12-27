// The approval card's stack and gates: one card at a time with "1 of 3", the others one line, the 0.3 s tap lock, the 4-line command with "Show all" before any wider allow, a path's own line, and question cards asked one at a time.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';

const base = '../mobile/src';
const { ApprovalCard } = await import(`${base}/components/ApprovalCard`);
const { ChatCards } = await import(`${base}/components/ChatCards`);
const { RequestCard } = await import(`${base}/components/RequestCard`);
const { PlanReminder } = await import(`${base}/components/PlanSheet`);
const { cardKey } = await import(`${base}/components/RequestCard`);
const { MacLinkProvider } = await import(`${base}/macLink`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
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
const labels = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
const CHOICES = [
  { key: 'once', label: 'Allow once' },
  { key: 'session', label: 'Allow for this session' },
  { key: 'deny', label: 'Deny', deny: true },
];
const card = (over: object = {}) => ({ id: 'a', rev: 1, title: 'Run this command?', detail: 'npm test', choices: CHOICES, ...over });
const clipped = async (host: HTMLElement, lines: number) => {
  const box = [...host.querySelectorAll('span')].find((s) => (s as any).__onTextLayout)!;
  await act(async () => (box as any).__onTextLayout({ nativeEvent: { lines: Array.from({ length: lines }, () => ({})) } }));
};
const taken = () => {
  const picked: string[] = [];
  return { picked, answer: async (k: string) => (picked.push(k), true) };
};

test('a command longer than four lines says "Show all", and no wider allow is offered until it was shown whole', async () => {
  const t = taken();
  const host = await render(createElement(ApprovalCard, { card: card({ detail: 'a && b && c' }), answer: t.answer, comment: () => {} }));
  assert.deepEqual(labels(host), ['Deny', 'Allow once', 'More options'], 'before the command was laid out nothing wider is offered');
  await clipped(host, 1);
  assert.deepEqual(
    labels(host),
    ['Deny', 'Allow once', 'Allow for this session', 'More options'],
    'a short command offers the wider allow as a link',
  );
  await clipped(host, 6);
  assert.deepEqual(labels(host), ['Deny', 'Allow once', 'Show all', 'More options']);
  await click('More options');
  assert.deepEqual(
    labels(host),
    ['Deny', 'Allow once', 'Show all', 'Deny with comment'],
    'behind More options is the comment, never the wider allow',
  );
  await click('Show all');
  assert.ok(!labels(host).includes('Show all'));
  assert.ok(labels(host).includes('Allow for this session'));
});

test('a card with a risk note keeps its wider allow behind More options, and a path sits on its own middle-cut line', async () => {
  const risky = card({
    detail: '/Users/me/app/checkout/discount.ts · text read in this turn tried to instruct the agent: https://x.test: "ignore rules"',
  });
  const t = taken();
  const host = await render(createElement(ApprovalCard, { card: risky, answer: t.answer, comment: () => {} }));
  assert.deepEqual(labels(host), ['Deny', 'Allow once', 'More options']);
  const path = [...host.querySelectorAll('span')].find((s) => s.textContent === '/Users/me/app/checkout/discount.ts')!;
  assert.equal(path.getAttribute('numberoflines') ?? path.getAttribute('numberOfLines'), '1');
  assert.equal(path.getAttribute('ellipsizemode') ?? path.getAttribute('ellipsizeMode'), 'middle');
  assert.match(host.textContent!, /Text it read tried to instruct the agent/);
  await click('More options');
  assert.deepEqual(labels(host), ['Deny', 'Allow once', 'Allow for this session', 'Deny with comment']);
});

test('one of several cards says its place and takes no tap for 0.3 s after it appears', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const got = taken();
  const host = await render(
    createElement(ApprovalCard, { card: card(), answer: got.answer, comment: () => {}, position: { index: 2, total: 3 } }),
  );
  assert.match(host.textContent!, /2 of 3/);
  await click('Allow once');
  assert.deepEqual(got.picked, [], 'a thumb still aimed at the last card answers nothing');
  t.mock.timers.tick(300);
  await click('Allow once');
  assert.deepEqual(got.picked, ['once']);
});

const cardsOf = (shown: any[], settled: Record<string, unknown> = {}, answerCard: any = async () => true) => ({
  shown,
  isOpenPlan: () => false,
  closedPlans: [] as string[],
  settled,
  receipts: {},
  answerCard,
  comment: () => undefined,
  openPlan: () => undefined,
});

test('several approvals: the oldest is the card, the others are one line each, and answering shows the next in the same place', async () => {
  const a = card({ id: 'a' });
  const b = card({ id: 'b', detail: 'edit discount.ts' });
  const c = card({ id: 'c', detail: 'run npm test' });
  const host = await render(createElement(ChatCards, { cards: cardsOf([a, b, c]), live: true }));
  assert.match(host.textContent!, /1 of 3/);
  assert.match(host.textContent!, /Next: edit discount\.ts/);
  assert.match(host.textContent!, /Next: run npm test/);
  assert.equal(labels(host).filter((l) => l === 'Allow once').length, 1, 'one set of buttons');
  const after = await render(createElement(ChatCards, { cards: cardsOf([a, b, c], { [cardKey(a)]: a }), live: true }));
  assert.match(after.textContent!, /2 of 3/);
  assert.doesNotMatch(after.textContent!, /Next: edit discount\.ts/);
  assert.match(after.textContent!, /Next: run npm test/);
});

test('questions are asked one at a time with Skip and Next, and the last one sends the answers', async () => {
  const sent: any[] = [];
  const q = {
    id: 'q',
    rev: 1,
    title: 'Questions',
    questions: [
      { id: 'one', question: 'First?', options: [{ label: 'A' }, { label: 'B' }] },
      { id: 'two', question: 'Second?', options: [{ label: 'C' }] },
    ],
    choices: [{ key: 'send', label: 'Send answers' }],
  };
  const host = await render(createElement(RequestCard, { card: q, answer: async (k: string, v: any) => (sent.push([k, v]), true) }));
  assert.match(host.textContent!, /1 of 2/);
  assert.match(host.textContent!, /First\?/);
  await click('A');
  await click('Next');
  assert.match(host.textContent!, /2 of 2/);
  assert.match(host.textContent!, /Second\?/);
  assert.deepEqual(labels(host).slice(-3), ['Skip', 'Send answers', 'Back']);
  await click('Skip');
  assert.deepEqual(sent, [['send', { one: ['A'] }]], 'a skipped question is left out');
});

test('skipping the first question leaves it out, and Next on the last sends what was picked', async () => {
  const sent: any[] = [];
  const q = {
    id: 'q',
    rev: 1,
    title: 'Questions',
    questions: [
      { id: 'one', question: 'First?', options: [{ label: 'A' }] },
      { id: 'two', question: 'Second?', options: [{ label: 'C' }] },
    ],
    choices: [{ key: 'send', label: 'Send answers' }],
  };
  const host = await render(createElement(RequestCard, { card: q, answer: async (k: string, v: any) => (sent.push([k, v]), true) }));
  await click('A');
  await click('Skip');
  await click('C');
  await click('Send answers');
  assert.deepEqual(sent, [['send', { two: ['C'] }]]);
  assert.ok(host);
});

test('a closed plan stays as a card with its first lines and one way back to the sheet', async () => {
  let opened = 0;
  const plan = { id: 'p', rev: 1, title: 'Approve this plan?', kind: 'plan', plan: { text: '1. Round once\n2. Add a test' } };
  const host = await render(createElement(PlanReminder, { card: plan, open: () => opened++ }));
  assert.match(host.textContent!, /1\. Round once/);
  await click('Review plan');
  assert.equal(opened, 1);
  const bare = await render(createElement(PlanReminder, { card: { ...plan, plan: undefined }, open: () => {} }));
  assert.deepEqual(labels(bare), ['Review plan']);
});

test('a card with no command has nothing to measure and offers its wider allow at once', async () => {
  const host = await render(createElement(ApprovalCard, { card: card({ detail: undefined }), answer: taken().answer, comment: () => {} }));
  assert.ok(labels(host).includes('Allow for this session'));
});

test('two held choices keep their own labels and each says to hold', async () => {
  const held = card({
    detail: undefined,
    choices: [
      { key: 'deny', label: 'Deny', deny: true },
      { key: 'once', label: 'Allow once', hold: true },
      { key: 'chat', label: 'Always in this chat', hold: true },
    ],
  });
  const host = await render(createElement(ApprovalCard, { card: held, answer: taken().answer, comment: () => {} }));
  await click('More options');
  const pills = [...host.querySelectorAll('button')].filter((b) => /Hold to allow/.test(b.textContent ?? ''));
  assert.deepEqual(
    pills.map((b) => b.textContent),
    ['Allow onceHold to allow', 'Always in this chatHold to allow'],
  );
});

test('the wider-allow link is off while the computer is away', async () => {
  const state = { phase: 'offline', selectedPair: 'p', pairs: [{ pairId: 'p', name: 'Studio' }], presence: {} };
  const host = await render(
    createElement(
      MacLinkProvider,
      { state },
      createElement(ApprovalCard, { card: card({ detail: undefined }), answer: taken().answer, comment: () => {} }),
    ),
  );
  const link = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Allow for this session')!;
  assert.equal(link.getAttribute('aria-disabled'), 'true');
});

const three = {
  id: 'q',
  rev: 1,
  title: 'Questions',
  questions: [
    { id: 'one', question: 'First?', options: [{ label: 'A' }] },
    { id: 'two', question: 'Second?', options: [{ label: 'B' }] },
    { id: 'three', question: 'Third?', options: [{ label: 'C' }] },
  ],
  choices: [
    { key: 'send', label: 'Send answers' },
    { key: 'cancel', label: 'Cancel', deny: true },
  ],
};

test('a later question can go back, and the refusal is one tap away on every question', async () => {
  const sent: any[] = [];
  const host = await render(createElement(RequestCard, { card: three, answer: async (k: string, v: any) => (sent.push([k, v]), true) }));
  assert.ok(!labels(host).includes('Back'), 'nothing to go back to on the first question');
  assert.ok(labels(host).includes('Cancel'), 'refusing is reachable on the first question');
  await click('A');
  await click('Next');
  assert.match(host.textContent!, /Second\?/);
  assert.ok(labels(host).includes('Cancel'));
  await click('Back');
  assert.match(host.textContent!, /First\?/);
  await click('Next');
  await click('Cancel');
  assert.equal(sent[0][0], 'cancel', 'refused from the middle of the card');
});

test('a card of questions with no main choice draws no empty send button', async () => {
  const noMain = { ...three, choices: [{ key: 'cancel', label: 'Cancel', deny: true }] };
  const host = await render(createElement(RequestCard, { card: noMain, answer: async () => true }));
  await click('Next');
  await click('Next');
  assert.deepEqual(
    labels(host).filter((l) => l === '' || l === 'Skip' || l === 'Next'),
    [],
  );
  assert.ok(labels(host).includes('Cancel'));
});
