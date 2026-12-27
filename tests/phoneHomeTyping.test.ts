// The home while a waiting message is changed on it: the new chat capsule and its fade make room for the message and its Save, and are back when the keyboard goes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { Home } = await at('screens/Home');
const stage = globalThis as any;

test('the new chat capsule steps aside while something on the home is typed', async () => {
  stage.__keyboardListeners = {};
  const el = document.createElement('div');
  const root = createRoot(el);
  await act(async () => root.render(createElement(Home, { newSession: () => undefined }, createElement('span', null, 'the list'))));
  const capsule = () => !!el.querySelector('[aria-label="Start a new chat"]');
  assert.equal(capsule(), true);
  await act(async () => stage.__keyboardListeners.keyboardWillShow({ endCoordinates: { screenY: 434 } }));
  assert.equal(capsule(), false, 'nothing lies over the field and its Save');
  assert.match(el.textContent!, /the list/);
  await act(async () => stage.__keyboardListeners.keyboardWillHide({}));
  assert.equal(capsule(), true);
  await act(async () => root.unmount());
});
