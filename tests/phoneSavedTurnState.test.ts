// A chat left while its turn ran opens on its saved rows as still working, not as finished (#5714): the saved rows keep the turn state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { fakeCache } from './support/phone/chat-cache-kit';

const threadPath = '../mobile/src/screens/Thread';
const cachePath = '../mobile/src/presentation/threadCache';
const { Thread } = await import(threadPath);
const { rememberRows, forgetRows, recentWorking } = await import(cachePath);

const KEY = JSON.stringify(['u', 'p', 'c']);
const rows = [
  { key: 'you', role: 'user', text: 'build it' },
  { key: 'run:s', role: 'step', text: 'Ran 2 commands' },
  { key: 'said', role: 'assistant', text: 'Two done.' },
];

async function open(answer: string, rowCache?: unknown, offline = false) {
  let release: () => void = () => {};
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: (method: string) => {
      if (method === 'chat.follow')
        return new Promise((resolve) => {
          release = () =>
            resolve({
              rev: 1,
              feedSeq: 0,
              session: { turn: answer, cards: [] },
              itemsShape: 'rows',
              items: [{ role: 'user', text: 'build it' }],
            });
        });
      return Promise.resolve(method === 'chat.read' ? { chatId: 'c', rows: [], more: false } : {});
    },
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const props = { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft(''), historyKey: KEY, rowCache };
  await act(async () => root.render(createElement(Thread, { ...props, offline })));
  await flush();
  return {
    // under a turn that is over its reply can be copied; under one that runs the agent thinks (once its last words have been still for a moment)
    worked: () => !!host.querySelector('[aria-label="Copy reply"]'),
    working: async () => {
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 2100))));
      return !!host.querySelector('[aria-label="Thinking"]');
    },
    goOffline: async () => {
      await act(async () => root.render(createElement(Thread, { ...props, offline: true })));
      await flush();
    },
    answer: async () => {
      await act(async () => release());
      await flush();
    },
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('rows left mid-turn open with no finished line, and the Mac’s answer settles it', async () => {
  forgetRows();
  rememberRows(KEY, rows, null, true);
  const chat = await open('idle');
  assert.equal(chat.worked(), false, 'a turn still under way is not drawn as finished');
  assert.equal(await chat.working(), true, 'it is drawn as working');
  await chat.answer();
  assert.equal(await chat.working(), false, 'the Mac says it ended');
  await chat.done();
});

test('rows left after the turn ended open as finished', async () => {
  forgetRows();
  rememberRows(KEY, rows);
  assert.equal(recentWorking(KEY), false);
  assert.equal(recentWorking('never kept'), false);
  const chat = await open('idle');
  assert.equal(chat.worked(), true);
  await chat.done();
});

test('a running chat left is kept as working, in memory and in the sealed copy', async () => {
  forgetRows();
  const { cache } = fakeCache();
  const chat = await open('running', cache);
  await chat.answer();
  assert.equal(recentWorking(KEY), true);
  await chat.done();
  await flush();
  assert.equal((await cache.loadChat(KEY)).working, true);
});

test('the sealed copy keeps the turn state only while a turn ran, and reads a copy kept without it', async () => {
  const { cache } = fakeCache();
  await cache.save('k', rows, null, true);
  assert.equal((await cache.loadChat('k')).working, true);
  await cache.save('k', rows, { files: 1, added: 2, removed: 3 }, true);
  assert.deepEqual((await cache.loadChat('k')).changes, { files: 1, added: 2, removed: 3 });
  await cache.save('k', rows);
  assert.equal('working' in (await cache.loadChat('k')), false);
});

test('a saved copy on disk left mid-turn opens without a finished line too', async () => {
  forgetRows();
  const { cache } = fakeCache();
  await cache.save(KEY, rows, null, true);
  const chat = await open('idle', cache);
  await flush();
  assert.equal(chat.worked(), false);
  await chat.done();
});

test('with no Mac to ask, saved rows are not claimed to be running', async () => {
  forgetRows();
  rememberRows(KEY, rows, null, true);
  const chat = await open('idle', undefined, true);
  assert.equal(await chat.working(), false);
  assert.equal(chat.worked(), true);
  assert.equal(recentWorking(KEY), true, 'what was kept is left as it was');
  await chat.done();
});

test('a link that drops under a running turn does not keep the chat as finished', async () => {
  forgetRows();
  const { cache } = fakeCache();
  const chat = await open('running', cache);
  await chat.answer();
  assert.equal(recentWorking(KEY), true);
  await chat.goOffline();
  await chat.done();
  await flush();
  assert.equal(recentWorking(KEY), true, 'the view held over the dropped link says nothing about the turn');
  assert.equal((await cache.loadChat(KEY)).working, true, 'nor does the sealed copy');
});
