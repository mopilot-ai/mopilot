// An input method's Escape and Enter in the app's dialogs (src/components/ui/Modal.tsx, the bug report form among them)
// and the global-shortcut recorder (src/components/pages/settings/Rows.tsx HotkeyField): cancelling a candidate
// closes nothing and records nothing; the same key without a composition still does.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { stubStore } from './support/stubs.ts';
import { waitFor } from './support/waitFor.ts';

const useStore = Object.assign((pick: (s: unknown) => unknown) => pick({ prefs: {} }), {
  subscribe: () => () => {},
  getState: () => ({ prefs: {} }),
});
stubStore({ useStore, setPrefs: () => {} });
// its math styles are a stylesheet Node can't load, and no test here reads a rendered body
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: { Markdown: () => null } });
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Modal } = await import('../src/components/ui/Modal.tsx');
const { HotkeyField } = await import('../src/components/pages/settings/Rows.tsx');

/** A dialog takes the focus in an animation frame after its effect ran: waits for that, up to a second. */
const until = (done: () => boolean) => act(() => waitFor(done, 'the dialog to take the keyboard'));
const key = (init: Record<string, unknown>) => new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }) as any;

test('a dialog stays open while Escape cancels an input method candidate, and closes on a plain Escape', async () => {
  let closed = 0;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(() =>
    root.render(createElement(Modal, { title: 'Report a bug', onClose: () => void closed++, children: createElement('textarea') })),
  );
  const field = host.querySelector('textarea')!;
  await act(() => field.dispatchEvent(key({ key: 'Escape', isComposing: true })));
  await act(() => field.dispatchEvent(key({ key: 'Escape', keyCode: 229 })));
  assert.equal(closed, 0);
  await act(() => field.dispatchEvent(key({ key: 'Escape' })));
  assert.equal(closed, 1);
  await act(() => root.unmount());
  host.remove();
});

test('the shortcut recorder ignores composing keys, stops on Escape and records a chord', async () => {
  const recorded: (string | null)[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(() => root.render(createElement(HotkeyField, { value: null, onChange: (acc: string | null) => recorded.push(acc) })));
  const start = () => host.querySelector('[aria-label="Edit shortcut"]') as HTMLElement;
  await act(() => start().click());
  await act(() => window.dispatchEvent(key({ key: 'Escape', isComposing: true })));
  await act(() => window.dispatchEvent(key({ key: 'k', code: 'KeyK', metaKey: true, keyCode: 229 })));
  assert.deepEqual(recorded, []);
  await act(() => window.dispatchEvent(key({ key: 'k', code: 'KeyK', metaKey: true })));
  assert.deepEqual(recorded, ['Command+K']);
  await act(() => root.unmount());
  host.remove();
});

test('the global-shortcut recorder shows a saved key as glyphs', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(() => root.render(createElement(HotkeyField, { value: 'Control+Shift+S', onChange: () => {} })));
  assert.equal(host.querySelector('kbd')!.textContent, '⌃⇧S');
  await act(() => root.unmount());
  host.remove();
});

test('a modal takes the keyboard from the box that opened it and gives it back', async () => {
  const box = document.body.appendChild(document.createElement('textarea'));
  box.focus();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Modal, { title: 'Record a skill', onClose: () => {}, children: 'x' })));
    await until(() => document.activeElement === host.querySelector('[role="dialog"]'));
    assert.equal(document.activeElement, host.querySelector('[role="dialog"]'));
    await act(async () => root.render(null));
    assert.equal(document.activeElement, box);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    box.remove();
  }
});

test('a card arriving while a picture is open takes no focus', async () => {
  const { cardAutoFocus } = await import('../src/components/thread/approvalLogic.ts');
  const viewer = document.body.appendChild(document.createElement('div'));
  viewer.setAttribute('aria-modal', 'true');
  const button = document.body.appendChild(document.createElement('button'));
  cardAutoFocus(button);
  assert.notEqual(document.activeElement, button);
  viewer.remove();
  cardAutoFocus(button);
  assert.equal(document.activeElement, button);
  button.remove();
});

test('the skill detail takes the keyboard', async () => {
  const { SkillDetailDialog } = await import('../src/components/skills/SkillDetailDialog.tsx');
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    const row = { title: 'Notes', copies: {} } as any;
    await act(async () => root.render(createElement(SkillDetailDialog, { row, onClose: () => {} })));
    await until(() => document.activeElement === host.querySelector('[role="dialog"]'));
    assert.equal(document.activeElement, host.querySelector('[role="dialog"]'));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('the confirmation and rewind questions take the keyboard too', async () => {
  const { ConfirmDialog } = await import('../src/components/plugins/ConfirmDialog.tsx');
  const { RewindDialog } = await import('../src/components/thread/RewindDialog.tsx');
  const { askRewind, answerRewind } = await import('../src/store/rewindChoice.ts');
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const focused = () => document.activeElement === host.querySelector('[role="dialog"]');
  try {
    const props = { title: 'Uninstall?', detail: 'd', action: 'Uninstall', onConfirm: () => {}, onClose: () => {} };
    await act(async () => root.render(createElement(ConfirmDialog, props)));
    await until(focused);
    assert.ok(focused(), 'confirm');
    await act(async () => root.render(createElement(RewindDialog)));
    await act(async () => void askRewind({ files: ['a'], more: 0, undo: true }));
    await until(focused);
    assert.ok(focused(), 'rewind');
    await act(async () => answerRewind('cancel'));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
