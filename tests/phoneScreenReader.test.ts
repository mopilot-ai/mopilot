// A list that VoiceOver reads keeps every row attached: the hook says whether the screen reader is on, read once at mount.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
// a variable, so the root typecheck does not take the phone app's modules in with this file
const nativePath = 'react-native';
const hookPath = '../mobile/src/remote/useScreenReader';
const { useScreenReader } = await import(hookPath);

async function readOnce(on: boolean | 'fails') {
  const g = globalThis as any;
  const seen: boolean[] = [];
  const native = await import(nativePath);
  const was = native.AccessibilityInfo.isScreenReaderEnabled;
  if (on === 'fails') native.AccessibilityInfo.isScreenReaderEnabled = () => Promise.reject(new Error('no'));
  else g.__phoneScreenReader = on;
  const Probe = () => (seen.push(useScreenReader()), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  await flush();
  await act(async () => root.unmount());
  g.__phoneScreenReader = undefined;
  native.AccessibilityInfo.isScreenReaderEnabled = was;
  return seen;
}

test('the screen reader being on is read once, and off or unreadable is off', async () => {
  assert.deepEqual((await readOnce(true)).slice(-1), [true]);
  assert.deepEqual((await readOnce(false)).slice(-1), [false]);
  assert.deepEqual((await readOnce('fails')).slice(-1), [false]);
});

test('a screen reader answering after the list is gone changes nothing', async () => {
  const native = await import(nativePath);
  const was = native.AccessibilityInfo.isScreenReaderEnabled;
  let answer!: (on: boolean) => void;
  native.AccessibilityInfo.isScreenReaderEnabled = () => new Promise<boolean>((resolve) => (answer = resolve));
  const seen: boolean[] = [];
  const Probe = () => (seen.push(useScreenReader()), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());
  const before = seen.length;
  answer(true);
  await flush();
  assert.equal(seen.length, before);
  native.AccessibilityInfo.isScreenReaderEnabled = was;
});

test('VoiceOver turned on or off while the list is open is followed', async () => {
  const g = globalThis as any;
  const seen: boolean[] = [];
  const Probe = () => (seen.push(useScreenReader()), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  await flush();
  assert.equal(seen.at(-1), false);
  await act(async () => g.__phoneA11yChange.screenReaderChanged(true));
  assert.equal(seen.at(-1), true, 'VoiceOver came on: rows are no longer detached');
  await act(async () => g.__phoneA11yChange.screenReaderChanged(false));
  assert.equal(seen.at(-1), false);
  await act(async () => root.unmount());
  assert.deepEqual(g.__phoneA11yChange, {}, 'the listeners are gone with the list');
});
