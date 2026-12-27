// The window's side of a dictation's words (src/components/ui/dictationWords.ts and dictationTarget.ts): the project its
// vocabulary comes from, and the tidied words replacing the raw ones only while the draft is as the dictation left it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import './support/dom.ts';
import { dictateInto } from '../src/components/ui/dictationTarget.ts';
import { cleanUp, dictationHints, dictationWords } from '../src/components/ui/dictationWords.ts';
import { dictationFolder } from '../src/components/composer/dictationFolder.ts';
import { useStore } from '../src/store/core.ts';
import { useHostAccess } from '../src/lib/host.ts';
import { reloadHostChats } from '../src/lib/hostChats.ts';
import { installNative } from '../src/lib/native.ts';
// the bridge's types only: loading it is what coverage counts
import '../src/lib/native/speech.ts';

const asked: string[][] = [];
let answer: () => Promise<unknown> = async () => 'Tidied.';
// the store saves what a test sets, so the bridge is there for the whole file
const quiet: any = new Proxy({}, { get: () => new Proxy({}, { get: () => async () => null }) });
const host = {
  access: async () => true,
  onAccess: () => () => {},
  remoteChats: async () => [{ chatId: 'far', hostId: 'box' }],
};
installNative(
  new Proxy(quiet, {
    get: (_t, key) => (key === 'speech' ? { cleanup: (...a: string[]) => (asked.push(a), answer()) } : key === 'host' ? host : quiet[key]),
  }),
);

const project = { id: 'p', name: 'Infra', roots: [{ path: '/work/infra' }] };
const vocabulary = [{ term: 'Kubernetes', heard: ['cube'], folder: '/work/infra' }];

test('a chat’s project, or a new chat’s, picks the words', () => {
  useStore.setState({
    threads: { c: { id: 'c', cwd: '/work/infra/src' } as any },
    savedProjects: [project as any],
    home: '/home',
    newChatProjectId: 'p',
    prefs: { ...useStore.getState().prefs, dictationVocabulary: vocabulary },
  });
  assert.equal(dictationFolder('c'), '/work/infra');
  assert.equal(dictationFolder(null), '/work/infra');
  assert.equal(dictationFolder('gone'), undefined);
  assert.equal(dictationWords('the cube', dictationFolder('c')), 'the Kubernetes');
  assert.deepEqual(dictationHints(dictationFolder('c')), ['Kubernetes']);
  useStore.setState({ newChatProjectId: 'none' });
  assert.equal(dictationWords('the cube', dictationFolder(null)), 'the cube');
});

test('the cleanup is asked for only when on, for a chat that is not at its limit, and failures keep the words', async () => {
  const swapped: string[] = [];
  const swap = (next: string) => swapped.push(next);
  const set = (dictationCleanup: boolean, chatLimited = {}) =>
    useStore.setState({ prefs: { ...useStore.getState().prefs, dictationCleanup }, chatLimited });
  set(false);
  cleanUp('c', 'raw', swap);
  set(true);
  cleanUp(null, 'raw', swap);
  cleanUp('c', 'raw', undefined);
  set(true, { c: { at: Date.now(), resetsAt: Date.now() + 3_600_000 } });
  cleanUp('c', 'raw', swap);
  assert.equal(asked.length, 0);
  set(true);
  const settle = () => new Promise((r) => setTimeout(r, 5));
  cleanUp('c', 'raw', swap);
  await settle();
  answer = async () => null;
  cleanUp('c', 'raw', swap);
  await settle();
  answer = async () => {
    throw new Error('refused');
  };
  cleanUp('c', 'raw', swap);
  await settle();
  assert.deepEqual(swapped, ['Tidied.']);
  assert.deepEqual(asked[0], ['c', 'raw']);
});

function composer(value: string) {
  const box = document.createElement('div');
  box.className = 'composer';
  const el = document.createElement('div') as any;
  el.tabIndex = 0;
  box.append(el);
  const elsewhere = document.createElement('button');
  document.body.append(box, elsewhere);
  let current = value;
  Object.defineProperties(el, { value: { get: () => current }, selectionStart: { get: () => current.length } });
  el.replaceRange = (start: number, end: number, insert: string) => {
    current = current.slice(0, start) + insert + current.slice(end);
  };
  el.setCaretAfter = () => {};
  window.getSelection()!.removeAllRanges();
  return { el, elsewhere, type: (t: string) => (current += t), text: () => current, box };
}

test('in the editor the tidied words replace the raw ones unless the person typed, left or closed it', () => {
  const kept = composer('Note:');
  dictateInto(kept.el, 'hello world', () => {})!('Hello, world.');
  assert.equal(kept.text(), 'Note: Hello, world.');
  const typed = composer('');
  const swap = dictateInto(typed.el, 'hello', () => {})!;
  typed.type('!');
  swap('Hello.');
  assert.equal(typed.text(), 'hello!');
  const away = composer('');
  const later = dictateInto(away.el, 'hello', () => {})!;
  away.elsewhere.focus();
  later('Hello.');
  assert.equal(away.text(), 'hello');
  away.elsewhere.blur();
  away.box.remove();
  later('Hello.');
  assert.equal(away.text(), 'hello');
  assert.equal(
    dictateInto(composer('').el, '  ', () => {}),
    undefined,
  );
});

test('words that landed while working elsewhere are never rewritten behind the editor’s Undo', () => {
  const away = composer('a');
  const edits: [number, number, string][] = [];
  const replace = away.el.replaceRange;
  away.el.replaceRange = (...args: [number, number, string]) => (edits.push(args), replace(...args));
  let appends = 0;
  const append = (update: (d: string) => string) => {
    appends++;
    // the draft is the editor's text: what is appended through state shows there, outside its Undo
    away.type(update(away.text()).slice(away.text().length));
  };
  away.elsewhere.focus();
  const swap = dictateInto(away.el, 'hello', append)!;
  assert.equal(away.text(), 'a hello');
  swap('Hello.');
  assert.equal(away.text(), 'a hello', 'still elsewhere: the words stay as said');
  away.elsewhere.blur();
  swap('Hello.');
  assert.equal(away.text(), 'a Hello.');
  assert.deepEqual(edits, [[1, 7, ' Hello.']], 'one edit of the editor, which Undo takes back');
  swap('Again.');
  assert.equal(away.text(), 'a Hello.');
  assert.equal(appends, 1);
  away.box.remove();
  swap('Once more.');
  assert.equal(away.text(), 'a Hello.');
  // no editor, no Undo: nothing to swap, so no model is asked; an update that never ran changes nothing either
  assert.equal(
    dictateInto(null, 'x', () => {}),
    undefined,
  );
  const idle = composer('b');
  idle.elsewhere.focus();
  dictateInto(idle.el, 'x', () => {})!('X.');
  assert.equal(idle.text(), 'b');
});

// last: Host stays on once main has said so
test('a chat on a machine is never tidied, whatever its agent: nothing is asked', async () => {
  useStore.setState({ prefs: { ...useStore.getState().prefs, dictationCleanup: true }, chatLimited: {} });
  const Gate = () => (useHostAccess(), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Gate)));
  const before = asked.length;
  const swap = () => assert.fail('a machine chat is not rewritten');
  // while the machines' chats are not read, the chat may be one of them
  cleanUp('far', 'raw', swap);
  await reloadHostChats();
  cleanUp('far', 'raw', swap);
  assert.equal(asked.length, before);
  act(() => root.unmount());
});
