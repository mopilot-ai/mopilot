// The question before cutting something off (src/components/pages/settings/ConsequenceConfirm.tsx): its Escape is its own, and the keyboard goes back to what opened it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { createElement, useState } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';

const { ConsequenceConfirm } = await import('../src/components/pages/settings/ConsequenceConfirm.tsx');

function Page({ takesOpener = false }: { takesOpener?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [gone, setGone] = useState(false);
  return createElement(
    'div',
    null,
    !gone && createElement('button', { id: 'open', onClick: () => setAsking(true) }, 'Turn off'),
    asking &&
      createElement(ConsequenceConfirm, {
        title: 'Turn off?',
        lines: ['It stops.'],
        action: 'Yes',
        onCancel: () => setAsking(false),
        onConfirm: () => (setAsking(false), setGone(takesOpener)),
      }),
  );
}
const press = async (el: Element, key: string) => {
  el.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }) as any);
  await flush();
};

test('Escape closes only the question, and the keyboard returns to the button that asked', async () => {
  let reached = 0;
  const count = () => reached++;
  window.addEventListener('keydown', count);
  const v = await render(createElement(Page));
  const open = v.host.querySelector('#open') as HTMLButtonElement;
  open.focus();
  await click(open);
  assert.equal(document.activeElement?.textContent, 'Cancel');
  await press(document.activeElement!, 'a');
  assert.equal(reached, 1);
  await press(document.activeElement!, 'Escape');
  assert.equal(reached, 1, 'the page behind never hears it');
  assert.equal(v.host.querySelector('[role=alertdialog]'), null);
  assert.equal(document.activeElement, open);
  window.removeEventListener('keydown', count);
  await v.unmount();
});

test('an action that takes the button away leaves the keyboard alone', async () => {
  const v = await render(createElement(Page, { takesOpener: true }));
  const open = v.host.querySelector('#open') as HTMLButtonElement;
  open.focus();
  await click(open);
  await click([...v.host.querySelectorAll('button')].find((b) => b.textContent === 'Yes')!);
  await flush();
  assert.equal(v.host.querySelector('#open'), null);
  assert.equal(document.activeElement, document.body);
  await v.unmount();
});
