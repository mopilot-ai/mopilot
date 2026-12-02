// Permission menus fit their chat column (src/components/composer/menuFit.ts): a menu anchored near a side pane stays
// inside the chat, so opening the permission picker does not hide the pane's browser page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h, useState } from 'react';
import { click, mount, setRect } from './support/composer-kit.ts';
import { fittedMenuWidth, useFittedMenuWidth } from '../src/components/composer/menuFit.ts';

test('fittedMenuWidth: preferred in a wide column, narrowed to the room beside the anchor, unchanged without layout', () => {
  assert.equal(fittedMenuWidth(56, 1000), 460);
  assert.equal(fittedMenuWidth(56, 486), 422);
  assert.equal(fittedMenuWidth(0, 458), 450);
  assert.equal(fittedMenuWidth(56, 486, 460, 300), 422, 'a floor below the room does not widen the menu');
  // an extremely narrow column keeps the menu's own minimum rather than a width that cannot show a row
  assert.equal(fittedMenuWidth(300, 320), 180);
  // no layout yet (a test, or the first paint) and a column left of the anchor keep the designed width
  assert.equal(fittedMenuWidth(0, 0), 460);
  assert.equal(fittedMenuWidth(500, 400), 460);
});

function Probe() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const { width, narrow } = useFittedMenuWidth(anchor, open);
  return h(
    'div',
    { className: 'thread-composer-area', 'data-width': width, 'data-narrow': narrow ? 'yes' : undefined },
    h('button', { ref: setAnchor, onClick: () => setOpen(true) }, 'open'),
  );
}

function NoAnchor() {
  const { width, narrow } = useFittedMenuWidth(null, true);
  return h('span', { 'data-width': width, 'data-narrow': narrow ? 'yes' : undefined });
}

test('useFittedMenuWidth: no anchor yet keeps the designed width', async () => {
  const m = await mount(h(NoAnchor));
  try {
    assert.equal(m.host.querySelector('span')!.dataset.width, '460');
    assert.equal(m.host.querySelector('span')!.dataset.narrow, undefined);
  } finally {
    await m.unmount();
  }
});

test('useFittedMenuWidth: measures the chat column when the menu opens, and follows the column resizing', async () => {
  const m = await mount(h(Probe));
  try {
    const column = m.host.querySelector<HTMLElement>('.thread-composer-area')!;
    const button = column.querySelector('button')!;
    setRect(column, { left: 0, width: 486, height: 400 });
    setRect(button, { left: 56, top: 300, width: 90, height: 28 });
    await click(button);
    assert.equal(column.dataset.width, '422');
    assert.equal(column.dataset.narrow, 'yes');
    // a resize that changes nothing keeps the same fit
    await act(async () => void window.dispatchEvent(new Event('resize')));
    assert.equal(column.dataset.width, '422');
    // a wider window, or a sidebar or pane closing, gives the menu its designed width back
    setRect(column, { left: 0, width: 1000, height: 400 });
    await act(async () => void window.dispatchEvent(new Event('resize')));
    assert.equal(column.dataset.width, '460');
    assert.equal(column.dataset.narrow, undefined);
  } finally {
    await m.unmount();
  }
});
