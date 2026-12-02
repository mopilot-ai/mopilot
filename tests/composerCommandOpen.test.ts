// src/components/ui/useComposerCommandOpen.ts: a composer command (the model-picker shortcut, a limit note's Change brain in
// MoMo's chat) opens the control of the composer it is for, and no other composer's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act, useState } from 'react';
import { render } from './support/shell-chrome-kit.ts';

const { useComposerCommandOpen } = await import('../src/components/ui/useComposerCommandOpen.ts');
const { dispatchComposerCommand } = await import('../src/lib/shortcutFocus.ts');

function Control({ name }: { name: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  useComposerCommandOpen('open-model-picker', { anchor, setOpen });
  return h('button', { ref: setAnchor, 'data-open': String(open) }, name);
}

test('the command opens the main composer’s control only; chatId targets a side composer and passes detail; after unmounting nothing listens', async () => {
  const details: unknown[] = [];
  const onEvent = (e: Event) => details.push((e as CustomEvent).detail);
  window.addEventListener('open-model-picker', onEvent);
  const r = await render(
    h(
      'div',
      null,
      h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(Control, { name: 'main' })),
      h('div', { 'data-composer-chat': 'b' }, h(Control, { name: 'side' })),
    ),
  );
  try {
    const state = () => [...r.host.querySelectorAll('button')].map((b) => `${b.textContent}:${b.dataset.open}`);
    assert.deepEqual(state(), ['main:false', 'side:false']);
    // an unmounted chatId never falls back to another chat's composer
    let dispatched = false;
    await act(async () => {
      dispatched = dispatchComposerCommand('open-model-picker', { chatId: 'missing' });
    });
    assert.equal(dispatched, false);
    assert.deepEqual(state(), ['main:false', 'side:false']);
    await act(async () => {
      dispatched = dispatchComposerCommand('open-model-picker', { chatId: 'b', detail: { harness: true } });
    });
    assert.equal(dispatched, true);
    assert.deepEqual(state(), ['main:false', 'side:true']);
    assert.deepEqual(details, [{ harness: true }]);
    // omitting options falls back to main composer
    await act(async () => {
      dispatched = dispatchComposerCommand('open-model-picker');
    });
    assert.equal(dispatched, true);
    assert.deepEqual(state(), ['main:true', 'side:true']);
    await r.unmount();
    await act(async () => void window.dispatchEvent(new Event('open-model-picker')));
    // no composer mounted at all returns false
    await act(async () => {
      dispatched = dispatchComposerCommand('open-model-picker');
    });
    assert.equal(dispatched, false);
  } finally {
    window.removeEventListener('open-model-picker', onEvent);
  }
});
