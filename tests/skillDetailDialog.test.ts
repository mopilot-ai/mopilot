// The skill dialog takes the keyboard from whatever had it (the message box, where Enter would send) and gives it back.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount } from './support/harness-ui-kit.ts';
import { stubStore } from './support/stubs.ts';
import { useFakeNative } from './support/ports/native.ts';

const { createElement: h, act } = await import('react');
stubStore({ navigate: () => {} });
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: { Markdown: () => null } });
const { SkillDetailDialog } = await import('../src/components/skills/SkillDetailDialog.tsx');

const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

test('the dialog takes the keyboard while it is open, and hands it back', async (t) => {
  useFakeNative(t, { fs: { readText: async () => '' } });
  const composer = document.body.appendChild(document.createElement('textarea'));
  composer.focus();
  const row = { key: 'tidy', title: 'Tidy', description: 'Tidy notes', copies: {} };
  const view = await mount(h(SkillDetailDialog, { row, onClose: () => {} }));
  await frame();
  const dialog = document.querySelector('[role="dialog"]')!;
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(document.activeElement, dialog);
  await view.unmount();
  assert.equal(document.activeElement, composer);
  composer.remove();
});
