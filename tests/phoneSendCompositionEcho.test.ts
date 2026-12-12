// Sending from the chat composer while an IME composition is marked (#5689): the field reports the committed letters after the send, and they must not come back into the composer; words the app puts back in the draft (Edit on a queued message) must.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDraftStore } from '../mobile/src/presentation/drafts';
import { joinDraft } from '../mobile/src/presentation/quoteChips';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';

const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);

const PLACEHOLDER = 'Message this chat';
const field = () => document.querySelector(`input[placeholder="${PLACEHOLDER}"]`) as HTMLInputElement;

async function mount() {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const sent: string[] = [];
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string, params: any) => {
      if (method === 'chat.send') sent.push(params.text);
      if (method === 'chat.follow') return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [] };
      return {};
    },
  };
  withOutbox(runtime);
  const draft = createDraftStore().of('chat');
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: draft })));
  await flush();
  return {
    draft,
    sent,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('I: a send with multi-syllable pinyin marked: the committed letters, reported twice and without the syllable breaks, leave the composer empty', async () => {
  const t = await mount();
  await inputText(PLACEHOLDER, 'ni hao'); // Apple's pinyin marks each syllable apart
  await click('Send');
  await flush();
  assert.deepEqual(t.sent, ['ni hao'], 'the message went once, with the letters');
  assert.equal(t.draft.get(), '');
  await inputText(PLACEHOLDER, 'nihao'); // the commit, as the field reports it
  await inputText(PLACEHOLDER, 'ni hao'); // and again
  assert.equal(t.draft.get(), '', 'neither report refills the draft');
  assert.equal(field().value, '', 'the field shows nothing');
  await inputText(PLACEHOLDER, 'x');
  assert.equal(t.draft.get(), 'x', 'the next words typed are typed');
  await t.done();
});

test('I: words the app puts back in the draft at once after a send are kept (Edit on the message the Mac holds)', async () => {
  const t = await mount();
  await inputText(PLACEHOLDER, 'ok');
  await click('Send');
  await flush();
  assert.equal(t.draft.get(), '');
  await act(async () => t.draft.set('ok')); // MacQueue's takeBack
  assert.equal(t.draft.get(), 'ok');
  assert.equal(field().value, 'ok');
  await t.done();
});

test('I: an Ask quote and a marked composition: the message goes with the quote, and the field’s report of the words alone does not come back', async () => {
  const t = await mount();
  await act(async () => t.draft.set(joinDraft(['> quoted words'], '')));
  await inputText(PLACEHOLDER, 'hii'); // the composition: what is typed in the field under the quote
  await click('Send');
  await flush();
  assert.deepEqual(t.sent, ['> quoted words\n\nhii']);
  assert.equal(t.draft.get(), '');
  await inputText(PLACEHOLDER, 'hii'); // the commit: the words, without the quote now gone
  assert.equal(t.draft.get(), '', 'the words did not come back');
  assert.equal(field().value, '');
  await t.done();
});
