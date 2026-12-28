// A sheet or overlay with a field lifts itself by the keyboard wherever the app frame pads nothing, with no caller knowing: over a chat on the native surface (Rename chat's sheet, the plan sheet) and on a page of its own (New chat's Folder sheet).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const g = globalThis as any;
const ownerPath = '../mobile/src/chat/keyboardOwner';
const sheetPath = '../mobile/src/components/BottomSheet';
const planPath = '../mobile/src/components/PlanSheet';
const { claimKeyboard, OutsideFrame, setFrontChat } = await import(ownerPath);
const { BottomSheet } = await import(sheetPath);
const { PlanSheet } = await import(planPath);

const mounted: { root: any; host: HTMLElement }[] = [];
let release: (() => void) | null = null;
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  release?.();
  release = null;
  setFrontChat(null);
  delete g.__phonePlatform;
  delete g.__keyboardListeners;
  delete g.__phoneTimings;
});

const listeners = () => g.__keyboardListeners as Record<string, (e?: any) => void>;
const moves = () => g.__phoneTimings as { to: number }[];

async function mount(node: unknown) {
  g.__phonePlatform = 'ios';
  g.__phoneTimings = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node as any));
  return host;
}
/** The overlay that fills the screen and holds the sheet at its bottom: the element whose padding is the lift. */
const overlay = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-style]')].find(
    (n) => JSON.parse(n.getAttribute('data-style') ?? '{}').justifyContent === 'flex-end',
  ) as HTMLElement;
const padding = (host: HTMLElement) => JSON.parse(overlay(host).getAttribute('data-style') ?? '{}').paddingBottom ?? 0;
const keyboardUp = (height = 320) =>
  act(async () => listeners().keyboardWillChangeFrame({ duration: 250, endCoordinates: { screenY: 606, height } }));

const field = () => createElement('input', { 'aria-label': 'Name' });
const card = { key: 'k', title: 'Plan', kind: 'plan' } as any;

test("Rename chat's sheet over a chat that owns the keyboard rides above the keyboard, and lets go with it", async () => {
  release = claimKeyboard('c');
  setFrontChat('c');
  const host = await mount(createElement(BottomSheet, { open: true, title: 'Rename', onClose: () => undefined }, field()));
  assert.equal(padding(host), 0);
  await keyboardUp();
  assert.equal(moves().at(-1)!.to, 320);
  await act(async () => listeners().keyboardWillHide({ duration: 200 }));
  assert.equal(moves().at(-1)!.to, 0);
});

test('the plan sheet over such a chat rides above the keyboard too', async () => {
  release = claimKeyboard('c');
  setFrontChat('c');
  const host = await mount(createElement(PlanSheet, { card, answer: async () => true, open: true, close: () => undefined }));
  await keyboardUp();
  assert.equal(moves().at(-1)!.to, 320);
  assert.ok(overlay(host));
});

test('a screen whose frame lifts (no chat on the surface in front) is not lifted twice: the sheet has no lift of its own', async () => {
  setFrontChat('c');
  const host = await mount(createElement(BottomSheet, { open: true, title: 'Rename', onClose: () => undefined }, field()));
  await keyboardUp();
  assert.equal(padding(host), 0);
});

test("the Folder sheet of New chat, a page the frame's lift does not reach, rides above the keyboard by itself", async () => {
  const sheet = createElement(BottomSheet, { open: true, title: 'Folder', onClose: () => undefined }, field());
  const host = await mount(createElement(OutsideFrame.Provider, { value: true }, sheet));
  assert.equal(padding(host), 0);
  await keyboardUp();
  assert.equal(moves().at(-1)!.to, 320);
  await act(async () => listeners().keyboardWillHide({ duration: 200 }));
  assert.equal(moves().at(-1)!.to, 0);
});
