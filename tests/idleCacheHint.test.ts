// What the person said to the idle-cache line is kept for a chat across a reload, as its newest hundred, and survives a window with no storage (src/lib/idleCacheHint.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { dismissedStamp, rememberDismissed, dismissedIn, IDLE_CACHE_HINT_CHATS } from '../src/lib/idleCacheHint.ts';

const KEY = 'mopilot.idleCacheDismissed';
const said: string[] = [];
installNativeStub({ app: { ignored: (context: string) => void said.push(context) } });

test('a dismissal is kept per chat with the idle period it was for, the newest hundred of them', () => {
  window.localStorage.clear();
  assert.equal(dismissedStamp('a'), null);
  rememberDismissed('a', 10);
  rememberDismissed('b', 20);
  assert.equal(dismissedStamp('a'), 10);
  assert.equal(dismissedStamp('b'), 20);
  rememberDismissed('a', 30);
  assert.equal(dismissedStamp('a'), 30);
  for (let i = 0; i < 120; i++) rememberDismissed(`c${i}`, i);
  assert.equal(Object.keys(JSON.parse(window.localStorage.getItem(KEY)!)).length, 100);
  assert.equal(dismissedStamp('c119'), 119);
  assert.equal(dismissedStamp('b'), null);
});

test('storage holding anything but a record of stamps says nothing was dismissed', () => {
  for (const raw of ['[]', '"x"', 'null', '{"a":"later"}']) {
    window.localStorage.setItem(KEY, raw);
    assert.equal(dismissedStamp('a'), null, raw);
  }
});

test('storage that cannot be read or written is noted, never thrown', () => {
  window.localStorage.setItem(KEY, '{broken');
  assert.equal(dismissedStamp('a'), null);
  const real = window.localStorage.setItem.bind(window.localStorage);
  Object.defineProperty(window.localStorage, 'setItem', {
    configurable: true,
    value: () => {
      throw new Error('full');
    },
  });
  rememberDismissed('a', 1);
  Object.defineProperty(window.localStorage, 'setItem', { configurable: true, value: real });
  assert.ok(said.some((c) => /read where the idle-cache line/.test(c)));
  assert.ok(said.some((c) => /remember where the idle-cache line/.test(c)));
  window.localStorage.clear();
});

test('the chats it was dismissed in are the last three, each once', () => {
  assert.equal(IDLE_CACHE_HINT_CHATS, 3);
  assert.deepEqual(dismissedIn(undefined, 'a'), ['a']);
  assert.deepEqual(dismissedIn(['a', 'b'], 'a'), ['a', 'b']);
  assert.deepEqual(dismissedIn(['a', 'b', 'c'], 'd'), ['b', 'c', 'd']);
});
