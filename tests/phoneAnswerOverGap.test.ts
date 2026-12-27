// An answer being made outlives a lost connection: its card stays on the page with the step, the picks and the words, and only what would send it is off until the computer is back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
const threadPath = '../mobile/src/screens/Thread';
const linkPath = '../mobile/src/macLink';
const answersPath = '../mobile/src/cardAnswers';
const { Thread } = await import(threadPath);
const { MacLinkProvider } = await import(linkPath);
const { forgetCardAnswers } = await import(answersPath);

const ASKED = {
  id: 'ask',
  rev: 1,
  title: 'Two questions',
  questions: [
    { id: 'where', question: 'Where to round?', options: [{ label: 'Per line' }, { label: 'At the end' }], isOther: true },
    { id: 'what', question: 'What to run after?', options: [{ label: 'Unit' }], multiSelect: true, isOther: true },
  ],
  choices: [
    { key: 'submit', label: 'Submit' },
    { key: 'cancel', label: 'Dismiss', deny: true },
  ],
};

/** An open chat with `cards` up, whose connection the test takes away and gives back. */
async function chat(t: any, cards: unknown[], { draft = '', ...extra }: { draft?: string; askChanges?: string } = {}) {
  // what the test before left on the same card is not this phone's
  forgetCardAnswers();
  const mac = { cards, relinks: 0, online: true, hold: null as Promise<unknown> | null };
  const calls: [string, any][] = [];
  const listeners = new Set<() => void>();
  const snapshot = () => ({
    selectedPair: 'p',
    generation: 1,
    phase: mac.online ? 'online' : 'offline',
    relinks: mac.relinks,
    pairs: [{ pairId: 'p', name: 'Studio' }],
    presence: {},
    user: { id: 'u' },
  });
  const runtime: any = {
    snapshot,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    onEvent: () => () => {},
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      if (method !== 'chat.follow') return {};
      await mac.hold;
      return {
        rev: 1,
        feedSeq: 0,
        session: { turn: 'awaitingUser', cards: mac.cards },
        itemsShape: 'rows',
        items: [{ key: 'r', role: 'assistant', text: 'One thing first.' }],
      };
    },
  };
  withOutbox(runtime, { notify: () => listeners.forEach((fn) => fn()) });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const drafts = fakeDraft(draft);
  const render = async () => {
    const page = createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts, offline: !mac.online, ...extra });
    await act(async () => root.render(createElement(MacLinkProvider, { state: snapshot(), runtime }, page)));
    await act(async () => listeners.forEach((fn) => fn()));
    for (let i = 0; i < 4; i++) await flush();
  };
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await render();
  const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name);
  return {
    mac,
    host,
    drafts,
    render,
    button,
    off: (name: string) => button(name)?.getAttribute('aria-disabled') === 'true',
    field: () => host.querySelector<HTMLInputElement>('[placeholder="Something else"]'),
    answers: () => calls.filter(([method]) => method === 'card.answer').map(([, p]) => [p.cardId, p.key, p.values]),
    lose: async () => {
      mac.online = false;
      await render();
    },
    back: async () => {
      mac.online = true;
      mac.relinks += 1;
      await render();
    },
  };
}

test('a question half answered as the connection goes is still half answered when it is back, and can be worked on meanwhile', async (t) => {
  const s = await chat(t, [ASKED]);
  assert.equal(s.button('Copy reply'), undefined);
  await click('At the end');
  await click('Next');
  await click('Unit');
  await inputText('Something else', 'and lint');
  const field = s.field();
  await s.lose();
  assert.match(s.host.textContent!, /2 of 2/);
  assert.equal(s.field(), field, 'the same field, so the keyboard and the caret stay');
  assert.equal(s.button('Copy reply'), undefined, 'nothing new under the card, which would move it');
  assert.match(s.host.textContent!, /No connection to your computer\. Answer here once it is back/);
  assert.deepEqual([s.off('Submit'), s.off('Skip'), s.off('Dismiss')], [true, true, true], 'nothing is sent into nowhere');
  await inputText('Something else', 'and lint too');
  await click('Back');
  assert.equal(s.off('Next'), false, 'the steps are the phone’s own');
  assert.equal(s.off('Skip'), false);
  await click('Next');
  await s.back();
  assert.equal(s.field()!.value, 'and lint too');
  assert.doesNotMatch(s.host.textContent!, /No connection to your computer/);
  await click('Submit');
  assert.deepEqual(s.answers(), [['ask', 'submit', { where: ['At the end'], what: ['Unit', 'and lint too'] }]]);
});

test('a gap too short to be told of takes no card away while the chat is read again', async (t) => {
  const s = await chat(t, [ASKED]);
  await inputText('Something else', 'my own');
  const field = s.field();
  let answered: (value?: unknown) => void = () => {};
  s.mac.hold = new Promise((ok) => (answered = ok));
  await s.back();
  assert.equal(s.field(), field, 'the read is still out');
  assert.equal(field!.value, 'my own');
  await act(async () => answered());
  await s.render();
  assert.equal(s.field(), field);
});

test('back again, a card sends nothing until the chat has been read over the new connection, for it may be another one by then', async (t) => {
  // one the Mac named and one a machine named: the second is answered whether or not the Mac is there
  const run = (id: string, more = {}) => ({ id, rev: 1, title: 'Run it?', choices: [{ key: 'once', label: `Allow ${id}` }], ...more });
  const s = await chat(t, [run('one'), ASKED, run('two', { viaMachine: true })]);
  await click('Next');
  await s.lose();
  assert.deepEqual([s.off('Allow one'), s.off('Submit')], [true, true]);
  let answered: (value?: unknown) => void = () => {};
  s.mac.hold = new Promise((ok) => (answered = ok));
  s.mac.cards = [run('one'), ASKED];
  await s.back();
  assert.deepEqual([s.off('Allow one'), s.off('Submit'), s.off('Skip')], [true, true, true], 'the chat is still being read');
  assert.doesNotMatch(s.host.textContent!, /No connection to your computer/, 'the computer is back');
  await act(async () => answered());
  await s.render();
  assert.deepEqual([s.off('Allow one'), s.off('Submit'), s.off('Skip')], [false, false, false]);
  await click('Allow one');
  assert.deepEqual(s.answers(), [['one', 'once', undefined]]);
});

test('a card a machine named is not sent to the Mac that has just come back', async (t) => {
  const s = await chat(t, [{ id: 'theirs', rev: 0, title: 'Run it?', choices: [{ key: 'once', label: 'Allow' }], viaMachine: true }]);
  assert.equal(s.off('Allow'), false);
  await s.lose();
  let answered: (value?: unknown) => void = () => {};
  s.mac.hold = new Promise((ok) => (answered = ok));
  s.mac.cards = [{ id: 'ours', rev: 3, title: 'Run it?', choices: [{ key: 'once', label: 'Allow' }] }];
  await s.back();
  assert.equal(s.off('Allow'), true, 'its name means nothing to the Mac');
  await act(async () => answered());
  await s.render();
  await click('Allow');
  assert.deepEqual(s.answers(), [['ours', 'once', undefined]]);
});

test('a question answered elsewhere while the phone was away goes when the computer says so', async (t) => {
  const s = await chat(t, [ASKED]);
  await click('Per line');
  await s.lose();
  assert.match(s.host.textContent!, /1 of 2/);
  s.mac.cards = [];
  await s.back();
  assert.doesNotMatch(s.host.textContent!, /1 of 2/);
});

test('a plan being read and an approval stay up without a connection, with their buttons off', async (t) => {
  const plan = {
    id: 'plan',
    rev: 1,
    title: 'Plan',
    kind: 'plan',
    plan: { text: 'Round once.' },
    choices: [{ key: 'ok', label: 'Approve plan' }],
  };
  const run = { id: 'run', rev: 1, title: 'Run this command?', detail: 'ls', choices: [{ key: 'once', label: 'Allow once' }] };
  const s = await chat(t, [plan, run]);
  assert.deepEqual([s.off('Approve plan'), s.off('Allow once')], [false, false]);
  await s.lose();
  assert.ok(s.button('Close plan'), 'the sheet the plan is read in is still open');
  assert.deepEqual([s.off('Approve plan'), s.off('Allow once')], [true, true]);
  await s.back();
  assert.deepEqual([s.off('Approve plan'), s.off('Allow once')], [false, false]);
});

const PLAN = {
  id: 'plan',
  rev: 1,
  title: 'Plan',
  kind: 'plan',
  plan: { text: 'Round once.' },
  choices: [
    { key: 'ok', label: 'Approve plan' },
    { key: 'no', label: 'Keep planning', deny: true },
  ],
};

test('a plan that was put away does not open by itself when the connection goes and comes back', async (t) => {
  const s = await chat(t, [PLAN]);
  const open = () => !!s.button('Close plan') && (s.button('Close plan')!.parentElement as HTMLElement).dataset.style?.includes('"flex"');
  assert.ok(open());
  await click('Close plan');
  assert.ok(!open());
  await s.lose();
  assert.ok(!open(), 'the connection went');
  await s.back();
  assert.ok(!open(), 'and is back');
  await click('Review plan');
  assert.ok(open());
});

test('the field that asks what should change in a plan is the same field over a lost connection', async (t) => {
  const s = await chat(t, [PLAN]);
  await click('Ask for changes');
  const asking = () => s.host.querySelector('[placeholder="What should change in the plan?"]');
  const field = asking();
  assert.ok(field);
  await s.lose();
  assert.equal(asking(), field, 'a new field would close the keyboard under the person’s hands');
  await s.back();
  assert.equal(asking(), field);
});

test('what should change in a plan is not sent before the chat was read again: the words stay, and the page says why', async (t) => {
  const s = await chat(t, [PLAN], { askChanges: JSON.stringify([PLAN.id, PLAN.rev]), draft: 'round once' });
  await s.lose();
  let answered: (value?: unknown) => void = () => {};
  s.mac.hold = new Promise((ok) => (answered = ok));
  await s.back();
  await click('Send message');
  assert.deepEqual([s.answers(), s.drafts.get()], [[], 'round once'], 'the plan on the page may be another one by now');
  assert.match(s.host.textContent!, /No connection to your computer/);
  await act(async () => answered());
  await s.render();
  await click('Send message');
  await s.render();
  assert.equal(s.answers().length, 1);
  assert.equal(s.drafts.get(), '');
});
