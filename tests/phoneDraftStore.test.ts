// The draft store keeps every chat's draft outside the React tree (#4986 F1): per-key handles, listeners only for their own key, and a clear that takes back only the text the computer accepted.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { ECHO_MS, createDraftStore, draftKey } from '../mobile/src/presentation/drafts';
import { joinDraft } from '../mobile/src/presentation/quoteChips';

test('A: a draft is read back, per account, computer and chat, and the handle for a key is the same one each time', () => {
  const store = createDraftStore();
  const a = store.of(draftKey('u', 'p', 'c1'));
  const b = store.of(draftKey('u', 'p', 'c2'));
  assert.equal(store.of(draftKey('u', 'p', 'c1')), a, 'a stable handle: a screen holding it is not re-rendered by another chat');
  assert.equal(a.get(), '');
  a.set('first');
  assert.equal(a.get(), 'first');
  assert.equal(b.get(), '', 'another chat has its own draft');
});

test('A: only a draft’s own listeners are told, once per change, and a listener that stopped is not', () => {
  const store = createDraftStore();
  const a = store.of('a');
  const b = store.of('b');
  const told: string[] = [];
  const stopA = a.subscribe(() => told.push('a'));
  b.subscribe(() => told.push('b'));
  a.set('x');
  a.set('x');
  assert.deepEqual(told, ['a'], 'the same text again is no change');
  b.set('y');
  stopA();
  a.set('z');
  assert.deepEqual(told, ['a', 'b']);
});

test('W: the computer accepted the text sent: only that text is taken back, and words typed meanwhile stay', () => {
  const store = createDraftStore();
  const a = store.of('a');
  const told: number[] = [];
  a.subscribe(() => told.push(1));
  a.set('hello');
  a.set('hello there');
  a.clear('hello');
  assert.equal(a.get(), 'hello there', 'a send of the older text does not erase what was typed since');
  assert.equal(told.length, 2, 'nothing changed, nobody is told');
  a.clear('hello there');
  assert.equal(a.get(), '');
  assert.equal(told.length, 3);
});

test('B: a draft outlives the screen that showed it: a handle asked for again finds the text (a closed chat, a push reply added to it)', () => {
  const store = createDraftStore();
  store.of('chat').set('half a thought');
  const later = store.of('chat');
  later.set(later.get() ? `${later.get()}\nreply from the notification` : 'reply');
  assert.equal(store.of('chat').get(), 'half a thought\nreply from the notification');
});

test('I: a listener that stops itself while the others are told does not break the walk', () => {
  const store = createDraftStore();
  const a = store.of('a');
  const told: string[] = [];
  const stop = a.subscribe(() => (told.push('one'), stop()));
  a.subscribe(() => told.push('two'));
  a.set('x');
  a.set('y');
  assert.deepEqual(told, ['one', 'two', 'two']);
});

test('I: a send while a composition is marked: the field reports the committed words after the clear, as often as it likes, and they do not refill the draft (#5689)', () => {
  const store = createDraftStore();
  const a = store.of('a');
  const told: number[] = [];
  a.subscribe(() => told.push(1));
  a.set('ni\u2006hao');
  a.clear('ni\u2006hao');
  a.typed('nihao'); // without the syllable break
  a.typed('ni hao'); // a second report of the same commit
  a.typed('ni\u2006hao');
  assert.equal(a.get(), '', 'the sent words are not back in the composer');
  assert.equal(told.length, 2, 'the reports change nothing, nobody is told');
});

test('I: words the app puts in the draft are never taken for the keyboard’s report, however soon after the send (Edit on a queued message, a paste, a chip, a retry)', () => {
  const store = createDraftStore();
  const a = store.of('a');
  a.set('ok');
  a.clear('ok');
  a.set('ok');
  assert.equal(a.get(), 'ok', 'restored by the app, not dropped');
  a.clear('ok');
  a.set('ok');
  a.typed('ok');
  assert.equal(a.get(), 'ok', 'a set ends the window: the same words from the field are then no change');
});

test('I: other words from the field end the window, and a clear that took nothing back opens none', () => {
  const store = createDraftStore();
  const a = store.of('a');
  a.set('hi');
  a.clear('hi');
  a.typed('h');
  assert.equal(a.get(), 'h', 'other words are typing');
  a.typed('hi');
  assert.equal(a.get(), 'hi', 'the window ended with them');
  a.clear('x');
  a.typed('');
  a.typed('hi');
  assert.equal(a.get(), 'hi', 'nothing was taken back, so there is no echo');
});

test('I: the window is short and belongs to one chat', () => {
  mock.timers.enable({ apis: ['Date'], now: 1000 });
  try {
    const store = createDraftStore();
    const a = store.of('a');
    const b = store.of('b');
    a.set('hi');
    a.clear('hi');
    b.typed('hi');
    assert.equal(b.get(), 'hi', 'another chat is not the echo of this one');
    mock.timers.tick(ECHO_MS);
    a.typed('hi');
    assert.equal(a.get(), 'hi', 'the same words a moment later are typed');
  } finally {
    mock.timers.reset();
  }
});

test('I: a draft with Ask quotes is sent whole, and the field reports only the words typed under them: that is the echo', () => {
  const store = createDraftStore();
  const a = store.of('a');
  const sent = joinDraft(['> from the reply'], 'ni\u2006hao');
  a.set(sent);
  a.clear(sent);
  a.typed('nihao');
  a.typed(joinDraft([], 'ni hao'));
  assert.equal(a.get(), '', 'the quotes went with the message, and so did the words');
  a.typed('x');
  assert.equal(a.get(), 'x');
});

test('I: the window is as short as the commit needs: a character typed after it is typed', () => {
  mock.timers.enable({ apis: ['Date'], now: 1000 });
  try {
    const a = createDraftStore().of('a');
    a.set('y');
    a.clear('y');
    mock.timers.tick(ECHO_MS - 1);
    a.typed('y');
    assert.equal(a.get(), '', 'inside the window: the commit');
    a.clear('y');
    assert.ok(ECHO_MS <= 300, 'a same-character key inside the window is dropped, so it stays short');
    mock.timers.tick(ECHO_MS);
    a.typed('y');
    assert.equal(a.get(), 'y', 'after it: a key');
  } finally {
    mock.timers.reset();
  }
});
