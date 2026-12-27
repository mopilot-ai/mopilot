// The window tells main which chats hold something in their message box at once, from a mounted box and from a saved draft, and says nothing twice (src/lib/composerActivity.ts, useComposerDraft.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';

const heard: string[][] = [];
const fail: { on: boolean; sync: boolean } = { on: false, sync: false };
installNativeStub({
  speech: {
    draft: async () => {},
    textDraft: async () => {},
    composerActive: (chats: string[]) => {
      heard.push(chats);
      if (fail.sync) throw new Error('no bridge');
      return fail.on ? Promise.reject(new Error('refused')) : Promise.resolve();
    },
  },
});
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const lib = await import('../src/lib/composerActivity.ts');
const { useComposerDraft } = await import('../src/components/composer/useComposerDraft.ts');

const wait = () => new Promise((resolve) => setImmediate(resolve));

test('a draft holds something with words, files or goal mode, and nothing when it is blank', () => {
  assert.equal(lib.draftHolds(undefined), false);
  assert.equal(lib.draftHolds({ text: '  \n', attachments: [] }), false);
  assert.equal(lib.draftHolds({ text: 'hello', attachments: [] }), true);
  assert.equal(lib.draftHolds({ text: '', attachments: [{}] }), true);
  assert.equal(lib.draftHolds({ text: '', attachments: [], goal: true }), true);
});

test('saved drafts and mounted boxes are said together, once each time they change', async () => {
  heard.length = 0;
  // the window's first answer, with a draft that came back from disk
  lib.restoreStoredDrafts({ a: { text: 'unsent', attachments: [] }, b: { text: '', attachments: [] } });
  assert.deepEqual(heard, [['a']]);
  // the same answer is not said again
  lib.announceComposerActivity();
  assert.equal(heard.length, 1);
  const who = Symbol('box');
  lib.setComposerFilled(who, 'c', true);
  assert.deepEqual(heard.at(-1), ['a', 'c']);
  lib.setStoredDraft('d', { text: '', attachments: [{}] });
  assert.deepEqual(heard.at(-1), ['a', 'c', 'd']);
  lib.setStoredDraft('a', { text: '', attachments: [] });
  lib.setComposerFilled(who, '', false);
  assert.deepEqual(heard.at(-1), ['d']);
  lib.restoreStoredDrafts({});
  assert.deepEqual(heard.at(-1), []);
});

test('an answer main did not hear is said again at the next change, and a missing bridge is noted, not thrown', async () => {
  lib.restoreStoredDrafts({});
  heard.length = 0;
  fail.on = true;
  lib.setStoredDraft('x', { text: 'a', attachments: [] });
  await wait();
  fail.on = false;
  // the failure forgot what was said: the same answer goes out again
  lib.announceComposerActivity();
  assert.equal(heard.length, 2);
  fail.sync = true;
  lib.setStoredDraft('y', { text: 'b', attachments: [] });
  fail.sync = false;
  lib.announceComposerActivity();
  assert.equal(heard.length, 4);
  lib.restoreStoredDrafts({});
});

test('a composer box says at once that it holds something, and when it goes away it stops saying it', async () => {
  lib.restoreStoredDrafts({});
  heard.length = 0;
  const root = createRoot(document.createElement('div'));
  const none: never[] = [];
  const Box = ({ text, chat = 'chat' }: { text: string; chat?: string }) => (useComposerDraft(chat, text, none, () => {}), null);
  await act(async () => root.render(createElement(Box, { text: 'hel' })));
  assert.deepEqual(heard.at(-1), ['chat']);
  // more typing says nothing new; the box emptied (sent) says so at once
  await act(async () => root.render(createElement(Box, { text: 'hello' })));
  const count = heard.length;
  await act(async () => root.render(createElement(Box, { text: '' })));
  assert.deepEqual(heard.at(-1), []);
  await act(async () => root.render(createElement(Box, { text: '   ' })));
  assert.equal(heard.length, count + 1);
  await act(async () => root.render(createElement(Box, { text: 'again', chat: 'other' })));
  assert.deepEqual(heard.at(-1), ['other']);
  await act(async () => root.unmount());
  assert.deepEqual(heard.at(-1), []);
});
