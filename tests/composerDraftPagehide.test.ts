// A window that goes away within the composer's own pause keeps the last edit: it is saved on pagehide, so a reload never brings back an older draft (a cleared box stays cleared).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';

const sent: [string, string][] = [];
installNativeStub({
  speech: {
    draft: async () => {},
    textDraft: async (key: string, d: any) => void sent.push([key, d.text]),
  },
});
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { saveDraft } = await import('../src/store/draftSave.ts');
const { useComposerDraft } = await import('../src/components/composer/useComposerDraft.ts');

const drafts: Record<string, any> = {};
const setDraft = (key: string, d: any) => {
  const previous = drafts[key];
  drafts[key] = d;
  saveDraft(key, d, previous, () => {});
};
const none: never[] = [];
const Composer = ({ text }: { text: string }) => (useComposerDraft('chat', text, none, setDraft), null);

test('a draft cleared just before the window goes away is written cleared, over the one still waiting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = createRoot(document.createElement('div'));
  const draw = (text: string) => act(async () => root.render(createElement(Composer, { text })));
  await draw('first prompt');
  // the composer's pause passes: the draft now waits for its write
  await act(async () => t.mock.timers.tick(200));
  await draw('');
  await act(async () => void window.dispatchEvent(new window.Event('pagehide')));
  assert.deepEqual(sent, [['chat', '']]);
  // nothing older is written afterwards: the composer's own timer can only say "cleared" again
  await act(async () => t.mock.timers.tick(5_000));
  assert.deepEqual([...new Set(sent.map(([, text]) => text))], ['']);

  // typing still within the pause is written too, already on beforeunload: a reload takes the page's draft access
  // away as the navigation starts, before pagehide (electron/platform/speechWindows.cjs)
  sent.length = 0;
  await draw('typed just now');
  await act(async () => void window.dispatchEvent(new window.Event('beforeunload')));
  assert.deepEqual(sent, [['chat', 'typed just now']]);
  await act(async () => root.unmount());
  sent.length = 0;
  window.dispatchEvent(new window.Event('pagehide'));
  assert.deepEqual(sent, []);
});
