// An account row's own notes in Accounts & billing: rename from its menu in place (the field stays open with the words until
// main has saved them), Pause and Resume from its menu, the Paused badge, and the email under a name the user gave. Real row and name field over a fake bridge.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { mockSource, popoverStubs } from './support/stubs.ts';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { fakeNative, installNativeStub } from './support/ports/native.ts';

mockSource('src/components/ui/Popover.tsx', popoverStubs());
const sets: any[] = [];
let refuse = false;
installNativeStub(
  fakeNative({
    accountMeta: {
      list: async () => ({}),
      set: async (...a: any[]) => {
        sets.push(a);
        if (refuse) throw new Error('refused');
        return {};
      },
      onChanged: () => () => undefined,
      history: async () => ({}),
      onHistoryChanged: () => () => undefined,
    },
  }),
);
const { AccountListRow } = await import('../src/components/accounts/AccountListRow.tsx');
const { useStore } = await import('../src/store/core.ts');
const { resetAccountMeta } = await import('../src/session/harness/accountMeta.ts');

const account = (over: any = {}) => ({
  id: 'b',
  harness: 'claude',
  email: 'b@example.test',
  plan: 'Max',
  kind: 'subscription',
  status: 'ok',
  usage: { windows: [], source: 'none', at: null },
  left: null,
  limited: null,
  ...over,
});
const row = (over: any = {}, account_: any = account()) => ({
  key: `claude:${account_.id}`,
  account: account_,
  name: account_.name ?? account_.email,
  plan: 'Max',
  state: 'signed-in',
  status: { text: 'Signed in', tone: 'ok' },
  short: null,
  windows: [],
  meter: null,
  paused: !!account_.paused,
  active: false,
  action: 'use',
  cli: null,
  chats: 0,
  note: null,
  ...over,
});

const roots: any[] = [];
async function render(r: any, removeLabel: string | null = 'Remove') {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(h(AccountListRow, { row: r, onAction: () => undefined, removeLabel, onRemove: () => undefined })));
  return el;
}
const press = (el: Element, label: string) =>
  act(async () => {
    (
      Array.from(el.querySelectorAll('button')).find(
        (b) => b.textContent === label || b.getAttribute('aria-label') === label,
      ) as HTMLElement
    ).click();
  });
const type = (input: any, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
const key = (input: any, k: string) =>
  act(async () => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
const menuItem = (el: Element, text: string) =>
  Array.from(el.querySelectorAll('[role=menuitem]')).find((b) => b.textContent === text) as HTMLElement | undefined;

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
  sets.length = 0;
  refuse = false;
  resetAccountMeta();
});

test('Rename opens the name in place; Enter saves what was typed and closes it', async () => {
  const el = await render(row());
  await press(el, 'More for b@example.test');
  await act(async () => menuItem(el, 'Rename')!.click());
  const input = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  assert.ok(input);
  assert.equal(input.value, '');
  assert.equal(input.placeholder, 'b@example.test');
  await type(input, 'Work');
  await key(input, 'Enter');
  assert.deepEqual(sets, [['claude', 'b', { name: 'Work' }]]);
  assert.equal(el.querySelector('input'), null);
});

test('leaving the field saves too, once; Escape keeps the old name; an unchanged name saves nothing', async () => {
  const el = await render(row({}, account({ name: 'Home' })));
  const open = async () => {
    await press(el, 'More for Home');
    await act(async () => menuItem(el, 'Rename')!.click());
    return el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  };
  let input = await open();
  assert.equal(input.value, 'Home');
  await type(input, 'Office');
  await key(input, 'Escape');
  assert.equal(el.querySelector('input'), null);
  assert.deepEqual(sets, []);
  input = await open();
  await type(input, 'Office');
  await act(async () => {
    input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }) as never);
  });
  assert.deepEqual(sets, [['claude', 'b', { name: 'Office' }]]);
  input = await open();
  await key(input, 'Enter');
  assert.equal(sets.length, 1, 'the name was not changed');
  // the account's own email shows under a name the user gave
  assert.match(el.textContent ?? '', /b@example.test/);
});

test('an empty name takes the account back to its own', async () => {
  const el = await render(row({}, account({ name: 'Home' })));
  await press(el, 'More for Home');
  await act(async () => menuItem(el, 'Rename')!.click());
  const input = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  await type(input, '  ');
  await key(input, 'Enter');
  assert.deepEqual(sets, [['claude', 'b', { name: '  ' }]]);
});

test('Pause in the menu pauses the account; a paused one shows the badge and the menu says Resume', async () => {
  const el = await render(row());
  await press(el, 'More for b@example.test');
  await act(async () => menuItem(el, 'Pause')!.click());
  assert.deepEqual(sets.pop(), ['claude', 'b', { paused: true }]);
  assert.equal(el.querySelector('[title="Automatic switching skips this account"]'), null);

  const paused = await render(row({ paused: true }, account({ paused: true })));
  assert.match(paused.textContent ?? '', /Paused/);
  assert.ok(paused.querySelector('[title="Automatic switching skips this account"]'));
  // no second Resume beside the menu
  assert.equal(
    Array.from(paused.querySelectorAll('button')).some((b) => b.textContent === 'Resume'),
    false,
  );
  await press(paused, 'More for b@example.test');
  assert.equal(menuItem(paused, 'Pause'), undefined);
  await act(async () => menuItem(paused, 'Resume')!.click());
  assert.deepEqual(sets.pop(), ['claude', 'b', { paused: false }]);
});

test('a key is never paused, a row with nothing to remove still renames, and a refused change is said', async () => {
  const key_ = await render(row({}, account({ kind: 'apiKey' })), null);
  await press(key_, 'More for b@example.test');
  assert.ok(menuItem(key_, 'Rename'));
  assert.equal(menuItem(key_, 'Pause'), undefined);
  assert.equal(menuItem(key_, 'Remove'), undefined);

  // one paused while it was a plan, billed as a key since, can still be resumed
  const keyed = await render(row({ paused: true }, account({ kind: 'apiKey' })), null);
  await press(keyed, 'More for b@example.test');
  await act(async () => menuItem(keyed, 'Resume')!.click());
  assert.deepEqual(sets.pop(), ['claude', 'b', { paused: false }]);

  refuse = true;
  const el = await render(row());
  await press(el, 'More for b@example.test');
  await act(async () => menuItem(el, 'Pause')!.click());
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  assert.equal(sets.length, 1);
  assert.equal(useStore.getState().toasts.at(-1)?.text, "Couldn't pause the account on this computer.");
});

test('a name main cannot save stays in the field, and saving it again works once it can', async () => {
  const el = await render(row());
  await press(el, 'More for b@example.test');
  await act(async () => menuItem(el, 'Rename')!.click());
  const input = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  await type(input, 'Kept words');
  refuse = true;
  await key(input, 'Enter');
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  // still open, with what was typed, and the refusal was said
  const still = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  assert.equal(still?.value, 'Kept words');
  assert.equal(sets.length, 1);
  assert.equal(useStore.getState().toasts.at(-1)?.text, "Couldn't save the new name on this computer.");
  refuse = false;
  await key(still, 'Enter');
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  assert.deepEqual(sets.at(-1), ['claude', 'b', { name: 'Kept words' }]);
  assert.equal(el.querySelector('input'), null);
});

test('a second Enter while the name is on its way saves nothing more, and Escape then keeps the field', async () => {
  let release: () => void = () => undefined;
  const slow = (await import('../src/lib/native.ts')).native as any;
  const set = slow.accountMeta.set;
  slow.accountMeta.set = (...a: any[]) => new Promise((r) => (sets.push(a), (release = () => r({}))));
  try {
    const el = await render(row());
    await press(el, 'More for b@example.test');
    await act(async () => menuItem(el, 'Rename')!.click());
    const input = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
    await type(input, 'Slow');
    await key(input, 'Enter');
    await key(input, 'Enter');
    await key(input, 'Escape');
    assert.equal(sets.length, 1);
    assert.ok(el.querySelector('input'), 'the field stays while the save is on its way');
    await act(async () => release());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    assert.equal(el.querySelector('input'), null);
  } finally {
    slow.accountMeta.set = set;
  }
});

test('Enter and the blur it causes together save once', async () => {
  const el = await render(row());
  await press(el, 'More for b@example.test');
  await act(async () => menuItem(el, 'Rename')!.click());
  const input = el.querySelector('input[aria-label="Account name"]') as HTMLInputElement;
  await type(input, 'Once');
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }) as never);
    input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }) as never);
  });
  assert.equal(sets.length, 1);
});
