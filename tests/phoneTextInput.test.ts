// The app's text field keeps its own text: typing is never written back, and what the app changes reaches the field once, unless letters it has not heard of yet stand there.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { useState } from 'react';
import { act, createElement, createRoot, inputText } from './support/phone/component-kit';

const path = '../mobile/src/ui/ds/TextInput';
const { TextInput } = await import(path);

let root: any;
let host: HTMLElement;
afterEach(async () => {
  delete (globalThis as any).__phoneFontScale;
  await act(async () => root.unmount());
  host.remove();
});
/** Draws the field and lists every command it gets from then on. */
async function draw(props: any, screen: any = TextInput) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const again = async (more: any = {}) => act(async () => root.render(createElement(screen, { placeholder: 'Words', ...props, ...more })));
  await again();
  const field = host.querySelector('input') as any;
  const told: any[] = (field.__told = []);
  return { field, told, again };
}

test('typing is not written back, and a text the app sets is, once', async () => {
  const heard: string[] = [];
  let set!: (text: string) => void;
  function Screen(props: any) {
    const [value, setValue] = useState('kept from yesterday');
    set = setValue;
    return createElement(TextInput, { ...props, value, onChangeText: (text: string) => (heard.push(text), setValue(text)) });
  }
  const { field, told } = await draw({}, Screen);
  assert.equal(field.value, 'kept from yesterday', 'it is there from the first frame');
  for (const text of ['a', 'ab', 'abc']) await inputText('Words', text);
  assert.deepEqual(heard, ['a', 'ab', 'abc']);
  assert.deepEqual(told, []);
  await act(async () => set(''));
  assert.deepEqual(told, [[3, '', -1, -1]], 'emptied by the app, for the text the field last reported');
  assert.equal(field.value, '');
  await act(async () => set(''));
  assert.equal(told.length, 1);
});

test('React Native is given the first text there is, and no later one: a field it only ever drew empty is measured empty and stays one line high', async () => {
  function Screen(props: any) {
    const [value, setValue] = useState('');
    return createElement(TextInput, { ...props, value, onChangeText: setValue });
  }
  const { field, told } = await draw({}, Screen);
  const drawn = () => field.getAttribute('data-drawn');
  assert.equal(drawn(), '');
  await inputText('Words', 'h');
  assert.equal(drawn(), 'h');
  await inputText('Words', 'hello there');
  await inputText('Words', '');
  assert.equal(drawn(), 'h');
  assert.deepEqual(told, [], 'typing is still not written back');
});

test('a text the app did not take is put back', async () => {
  const seen: any[] = [];
  const { field, told } = await draw({ value: 'sent', onChange: (e: any) => seen.push(e.nativeEvent.text) });
  await inputText('Words', 'sent again');
  assert.deepEqual(seen, ['sent again']);
  assert.deepEqual(told, [[1, 'sent', -1, -1]]);
  assert.equal(field.value, 'sent');
});

test('letters the app has not heard of yet win over what it writes', async () => {
  const { field, told, again } = await draw({ value: 'one', onChangeText: () => {} });
  // the field has changed, and its report is still on the way
  field.__events = 1;
  field.value = 'one t';
  await again({ value: 'one two three' });
  assert.deepEqual(told, [[0, 'one two three', -1, -1]]);
  assert.equal(field.value, 'one t');
});

test('a new colour or text size sets the text anew, so none of it keeps the old look or comes back as it was drawn', async () => {
  const style = { fontSize: 17, color: '#111111' };
  const { told, again } = await draw({ value: 'a draft', style });
  await again({ style: { ...style } });
  assert.deepEqual(told, [], 'the same look');
  await again({ style: { ...style, color: '#eeeeee' } });
  assert.deepEqual(told.splice(0), [
    [0, '', -1, -1],
    [0, 'a draft', -1, -1],
  ]);
  (globalThis as any).__phoneFontScale = 2;
  await again({ style: { ...style, color: '#eeeeee' } });
  assert.equal(told.length, 2);
});

test('a caret is placed without touching the text, and with a new text in one step', async () => {
  const ref: { current: any } = { current: null };
  const { field, told, again } = await draw({ value: 'hello', ref });
  assert.equal(ref.current, field);
  await again({ ref, selection: { start: 2 } });
  assert.deepEqual(told.splice(0), [[0, null, 2, 2]]);
  const refs: any[] = [];
  await again({ value: 'hello there', selection: { start: 5, end: 11 }, ref: (el: any) => refs.push(el) });
  assert.deepEqual(told, [[0, 'hello there', 5, 11]]);
  assert.equal(refs.at(-1), field);
});

test('without a value it is the plain field', async () => {
  const { field, told } = await draw({ defaultValue: 'x' });
  await inputText('Words', 'xy');
  assert.equal(field.value, 'xy');
  assert.deepEqual(told, []);
});

test('an empty field of several lines says its name once: iOS adds the placeholder to the name by itself', async () => {
  const name = (field: any) => field.getAttribute('aria-label');
  const { field, again } = await draw({ multiline: true, accessibilityLabel: 'Words', value: '' });
  assert.equal(name(field), 'Words');
  await again({ value: 'typed' });
  assert.equal(name(host.querySelector('input')), 'Words', 'with a text in it nothing else names it');
  await again({ value: '', accessibilityLabel: 'Message this chat' });
  assert.equal(name(host.querySelector('input')), 'Message this chat', 'a name of its own stays');
  await again({ value: '', multiline: false });
  assert.equal(name(host.querySelector('input')), 'Words', 'a field of one line does not add it');
});
