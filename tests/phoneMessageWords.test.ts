// Words the agent or the app wrote with marks around them, as the phone draws them: what a message of yours quotes stands above it in the bubble, and a question's Markdown marks are drawn, never shown.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';
import { withOutbox } from './support/phone/outbox-kit';

const bubblePath = '../mobile/src/components/MessageBubble';
const cardPath = '../mobile/src/components/RequestCard';
const { MessageBubble } = await import(bubblePath);
const { RequestCard } = await import(cardPath);
const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  return host;
}
const labels = (host: HTMLElement) => [...host.querySelectorAll('[aria-label]')].map((n) => n.getAttribute('aria-label'));
const styled = (host: HTMLElement, words: string) =>
  [...host.querySelectorAll('span')]
    .filter((n) => n.textContent === words)
    .map((n) => JSON.parse(n.getAttribute('data-style') ?? '{}'))
    .at(-1);

test('a message shows the file, the lines, the start of the text and your note above your words, and says it in one breath', async () => {
  const quoted = [
    { file: 'main.ts', lines: '12-14', text: 'const a = 1;', note: 'Why?' },
    { file: 'ui.tsx', lines: '3' },
    { text: 'picked words' },
  ];
  const host = await mount(createElement(MessageBubble, { role: 'user', text: 'Tidy this up', quoted }));
  assert.equal(host.textContent, 'main.ts · Lines 12-14const a = 1;Why?ui.tsx · Line 3picked wordsTidy this up');
  assert.deepEqual(labels(host), [
    'Quoted: main.ts · Lines 12-14\nconst a = 1;\nWhy?',
    'Quoted: ui.tsx · Line 3',
    'Quoted: picked words',
    'You: Tidy this up',
  ]);
  const alone = await mount(
    createElement(MessageBubble, { role: 'user', text: '', images: 1, messageId: 'm', quoted: [{ text: 'only this' }] }),
  );
  assert.match(alone.textContent!, /only this/, 'pictures and a quote with no words still show the quote');
  assert.ok(!labels(alone).includes('You: '), 'and no empty line for the words');
});

test("a question and its options are drawn with their marks and read without them; an approval's title keeps every character", async () => {
  const answers: any[] = [];
  const card = {
    id: 'q',
    rev: 1,
    title: 'Keep `main` or **drop** it?',
    questions: [{ id: 'a', question: 'Keep `main`, _really_, ~~or not~~?', options: [{ label: 'Use `git rebase`' }, { label: 'No' }] }],
    choices: [{ key: 'submit', label: 'Send' }],
  };
  const host = await mount(
    createElement(RequestCard, { card, answer: async (key: string, values: any) => (answers.push([key, values]), true) }),
  );
  assert.match(host.textContent!, /^Keep main or drop it\?Keep main, really, or not\?Use git rebaseNo/);
  assert.equal(styled(host, 'main')?.fontFamily, 'ui-monospace');
  assert.equal(styled(host, 'really')?.fontStyle, 'italic');
  assert.equal(styled(host, 'or not')?.textDecorationLine, 'line-through');
  const option = host.querySelector('[aria-label="Use git rebase"]') as HTMLElement;
  await act(async () => option.click());
  await act(async () => (host.querySelector('[aria-label="Send"]') as HTMLElement).click());
  assert.deepEqual(answers, [['submit', { a: ['Use `git rebase`'] }]], 'the answer is the option as the agent wrote it');
  const approval = await mount(
    createElement(RequestCard, { card: { id: 'p', rev: 1, title: 'Edit __init__.py?', choices: [] }, answer: async () => true }),
  );
  assert.match(approval.textContent!, /^Edit __init__\.py\?/);
  // a question may have only its header, or nothing but its options
  const bare = (question: object) =>
    mount(
      createElement(RequestCard, {
        card: { id: 'b', rev: 1, title: 'A question for you', questions: [question], choices: [] },
        answer: async () => true,
      }),
    );
  assert.equal((await bare({ id: 'h', header: 'Pick **one**' })).textContent, 'A question for youPick one');
  assert.equal((await bare({ id: 'n' })).textContent, 'A question for you');
});

test('a message sent again with what it quoted reads as its words while it waits', async () => {
  const queuedPath = '../mobile/src/components/QueuedMessages';
  const { QueuedMessages } = await import(queuedPath);
  const text = '\n# Selected text:\n<selected-text>\n["picked"]\n</selected-text>\n\n## My request:\nAnd here?\n';
  const items = [{ id: 'a', pairId: 'p', chatId: 'c', text, attachments: [], at: Date.now(), status: 'queued', error: null }];
  const host = await mount(createElement(QueuedMessages, { items, cancel: () => {}, retry: () => {}, readOnly: true }));
  assert.match(host.textContent!, /^And here\?/);
});

test('Retry under a stopped turn sends the message whole, and is not there when only its words are known', async () => {
  const page = async (mine: object) => {
    const sent: string[] = [];
    const rig = scripted((method, params) => {
      if (method === 'chat.send') sent.push(params.text);
      if (method !== 'chat.follow') return undefined;
      const items = [
        { id: 'u', role: 'user', text: 'Tidy this up', ...mine },
        { id: 'f', role: 'failure', text: 'The service is overloaded.' },
      ];
      return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items };
    });
    withOutbox(rig.runtime);
    const host = await mount(createElement(Thread, { runtime: rig.runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') }));
    await flush();
    await flush();
    return { sent, host, retry: () => [...host.querySelectorAll('button')].some((b) => b.textContent === 'Retry') };
  };
  const quoted = [{ text: 'The reply said this', note: 'Shorter' }];
  const whole = await page({ quoted, asSent: 'quotes and words' });
  assert.equal(whole.retry(), true);
  await click('Retry');
  await flush();
  assert.deepEqual(whole.sent, ['quotes and words']);
  assert.equal((await page({ quoted })).retry(), false, 'the words alone would be another message');
  assert.equal((await page({})).retry(), true);
});

test('no Retry is offered for a message with pictures, and a stopped turn says to send it again', async () => {
  const hint = /To retry, send your message again with its pictures or quotes\./;
  const page = async (mine: object, end: object) => {
    const rig = scripted((method) => {
      if (method !== 'chat.follow') return undefined;
      const items = [{ id: 'u', role: 'user', text: 'Tidy this up', ...mine }, end];
      return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items };
    });
    withOutbox(rig.runtime);
    const host = await mount(createElement(Thread, { runtime: rig.runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') }));
    await flush();
    await flush();
    const retry = [...host.querySelectorAll('button')].some((b) => b.textContent === 'Retry' || b.getAttribute('aria-label') === 'Retry');
    return { retry, text: host.textContent! };
  };
  const failure = { id: 'f', role: 'failure', text: 'The service is overloaded.' };
  const reply = { id: 'r', role: 'assistant', text: 'Done.' };
  // a picture of the Mac's, the same with what its agent got beside the words, and one of a machine's chat
  for (const mine of [{ images: 1 }, { images: 2, asSent: 'quotes and words' }, { hostPictures: true }]) {
    const stopped = await page(mine, failure);
    assert.equal(stopped.retry, false);
    assert.match(stopped.text, hint);
    assert.equal((await page(mine, reply)).retry, false);
  }
  assert.equal((await page({}, reply)).retry, true);
  assert.doesNotMatch((await page({}, failure)).text, hint);
  // nothing to resend for a model that is gone, and the hint is only about resending
  assert.doesNotMatch((await page({ images: 1 }, { ...failure, text: 'model_not_found' })).text, hint);
});
