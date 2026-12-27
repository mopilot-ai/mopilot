// The composer's overlays: the sketch pad (src/components/composer/SketchPad.tsx) takes the keyboard and closes on Escape,
// and a pasted image's thumbnail (ComposerAttachments.tsx) opens the preview a sent image opens.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, fire } from './support/composer-kit.ts';
import { fx, mountComposer, reset, settle, store } from './support/composer-setup.ts';

beforeEach(() => reset());
const W = window as any;

test('sketch takes the keyboard and Escape closes it, unless an input method is composing', async () => {
  const m = await mountComposer({ threadId: null });
  try {
    await fire(window, new W.Event('open-sketch'));
    await settle();
    const pad = $('.sketch');
    assert.equal(document.activeElement, pad);
    const press = (init: object) => fire(pad, new W.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    await press({ key: 'a' });
    await press({ key: 'Escape', isComposing: true });
    assert.ok($('.sketch'));
    // handled: the window's own Escape (closing the side pane) stays out of it
    const escape = new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await fire(pad, escape);
    assert.equal(escape.defaultPrevented, true);
    assert.ok(!$('.sketch'));
  } finally {
    await m.unmount();
  }
});

test('an image attachment thumbnail opens the preview, and Escape closes it', async () => {
  store.set({
    drafts: { home: { text: '', attachments: [{ kind: 'image', path: '/p.png', name: 'p.png', previewUrl: 'data:x' }] } },
  });
  const m = await mountComposer({ threadId: null });
  try {
    await click($('.attachment img'));
    assert.equal(document.querySelector('.lightbox-image')?.getAttribute('src'), 'data:x');
    await fire(window, new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!document.querySelector('.lightbox'));
  } finally {
    await m.unmount();
  }
});

test('the + menu: a Computer History or Record a skill row that cannot be used says why where its description goes', async () => {
  const m = await mountComposer({ threadId: null });
  try {
    await click($('[aria-label="Add files and more"]'));
    const desc = (title: string) =>
      $$('.add-panel-item')
        .find((x) => x.querySelector('.add-panel-title')!.textContent === title)!
        .querySelector('.add-panel-desc')!.textContent;
    assert.equal(desc('Computer History'), "This chat can't take shared memories");
    assert.equal(desc('Record a skill'), "This chat can't take a recording");
    fx.chatCaps = { computerHistory: { state: 'native' }, goal: { state: 'none' } };
    await m.rerender();
    assert.equal(desc('Computer History'), 'Share what you were working on');
    assert.equal(desc('Record a skill'), 'Show a task once to make it repeatable');
  } finally {
    await m.unmount();
  }
});
