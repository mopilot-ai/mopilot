// Escape pressed while nothing has the focus (src/lib/dialogKeys.ts): the dialog on top hears it, alone, as if the focus were still inside.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { createElement as h, useState } from 'react';
import { render, flush } from './support/shell-chrome-kit.ts';

const { ConsequenceConfirm } = await import('../src/components/pages/settings/ConsequenceConfirm.tsx');
const { Modal } = await import('../src/components/ui/Modal.tsx');
const { installDialogKeys } = await import('../src/lib/dialogKeys.ts');
installDialogKeys();

const closed: string[] = [];
/** A modal with a question over it, as Settings asks one from a dialog. */
function Page() {
  const [open, setOpen] = useState(['modal', 'question']);
  const close = (name: string) => () => (closed.push(name), setOpen((now) => now.filter((n) => n !== name)));
  return h(
    'div',
    null,
    open.includes('modal') && h(Modal, { title: 'Rename', onClose: close('modal'), children: 'Words' }),
    open.includes('question') &&
      h(ConsequenceConfirm, {
        title: 'Turn off?',
        lines: ['It stops.'],
        action: 'Yes',
        onCancel: close('question'),
        onConfirm: () => undefined,
      }),
  );
}
const press = async (init: object, at: any = document.body) => {
  const e = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
  at.dispatchEvent(e);
  await flush();
  return e;
};

test('after a click on the text of a question, Escape closes the question, then the dialog under it', async (t) => {
  const heard: any[] = [];
  const page = (e: any) => heard.push(e.target);
  window.addEventListener('keydown', page);
  t.after(() => window.removeEventListener('keydown', page));
  const v = await render(h(Page));
  t.after(() => v.unmount());
  (document.activeElement as HTMLElement).blur();
  assert.equal(document.activeElement, document.body);
  await press({ key: 'a' });
  await press({ isComposing: true });
  assert.deepEqual(closed, [], 'another key, and one of an input method, close nothing');
  heard.length = 0;
  await press({});
  assert.deepEqual([closed, heard], [['question'], []], 'neither the dialog under it nor the page heard it');
  await press({});
  assert.deepEqual(closed, ['question', 'modal']);
  assert.equal(heard.length, 1, 'heard once, from the dialog');
  const passed = await press({});
  assert.deepEqual([heard.at(-1), passed.defaultPrevented], [document.body, false], 'with no dialog the key is the page’s');
});

test('a dialog that handles the key keeps it from the page; a menu open over a dialog hears its own', async (t) => {
  const box = document.createElement('div');
  box.innerHTML = '<div class="sketch-backdrop"><div role="dialog"></div></div>';
  document.body.append(box);
  t.after(() => box.remove());
  let handled = 0;
  box.addEventListener('keydown', (e) => (handled++, e.preventDefault()));
  assert.deepEqual([(await press({})).defaultPrevented, handled], [true, 1]);
  const menu = Object.assign(document.createElement('div'), { className: 'popover-layer' });
  document.body.append(menu);
  t.after(() => menu.remove());
  assert.deepEqual([(await press({})).defaultPrevented, handled], [false, 1]);
});
