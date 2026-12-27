// Resting on a chat's link to a local image shows a small preview with its size; a broken or huge one shows nothing.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { popoverStubs } from './support/stubs.ts';

mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs() });
mock.module('../src/components/markdown/LinkPeek.tsx', { namedExports: { REST_MS: 450 } });
const pictures: any[] = [];
(globalThis as any).Image = class {
  naturalWidth = 0;
  naturalHeight = 0;
  src = '';
  onload?: () => void;
  constructor() {
    pictures.push(this);
  }
};
const { createElement: h, act } = await import('react');
const { ImagePeek, PEEK_MAX_PIXELS } = await import('../src/components/markdown/ImagePeek.tsx');

const fire = (el: Element, type: string) => act(async () => void el.dispatchEvent(new Event(type, { bubbles: true })));

test('the preview opens after the rest, shows the size, and goes when the pointer leaves or the page scrolls', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = await render(h(ImagePeek, { path: '/repo/shot.png', children: h('a', { href: '#' }, 'shot.png') }));
  const anchor = v.host.querySelector('a')!;
  const enter = () => fire(anchor, 'mouseover');
  const rest = () => act(async () => t.mock.timers.tick(450));
  const load = (width: number, height: number) =>
    act(async () => {
      Object.assign(pictures.at(-1), { naturalWidth: width, naturalHeight: height });
      pictures.at(-1).onload();
    });
  const card = () => document.querySelector('.image-peek-size')?.textContent;
  await enter();
  assert.equal(pictures.length, 0, 'nothing is read before the rest');
  await rest();
  assert.equal(card(), undefined, 'nothing until it loads');
  assert.match(pictures[0].src, /shot\.png/);
  await load(640, 480);
  assert.equal(card(), '640 × 480');
  await act(async () => void window.dispatchEvent(new Event('scroll')));
  assert.equal(card(), undefined);
  await enter();
  await rest();
  await load(10, 10);
  await fire(anchor, 'mouseout');
  assert.equal(card(), undefined);
  for (const [w, h2] of [
    [0, 10],
    [10, 0],
    [PEEK_MAX_PIXELS, 2],
  ]) {
    await enter();
    await rest();
    await load(w, h2);
    assert.equal(card(), undefined);
    await fire(anchor, 'mousedown');
  }
  // keyboard focus shows it too; a click's focus does not
  const link = v.host.querySelector('a')!;
  let visible = false;
  (link as any).matches = () => visible;
  const before = pictures.length;
  await fire(link, 'focusin');
  await rest();
  assert.equal(pictures.length, before);
  visible = true;
  await fire(link, 'focusin');
  await rest();
  assert.equal(pictures.length, before + 1);
  await fire(link, 'focusout');
  await load(5, 5);
  assert.equal(card(), undefined, 'a load that ends after it closed shows nothing');
  await v.unmount();
});

test('a link to anything else shows nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const path of [undefined, '/repo/a.ts']) {
    const v = await render(h(ImagePeek, { path, children: h('a', null, 'x') }));
    const before = pictures.length;
    await fire(v.host.querySelector('a')!, 'mouseover');
    await act(async () => t.mock.timers.tick(450));
    assert.equal(pictures.length, before);
    await v.unmount();
  }
});

test('the link is the same element before and after its lookup answers, and after the file goes', async () => {
  const link = () => h('a', { href: '#' }, 'chart');
  const v = await render(h(ImagePeek, { path: undefined, children: link() }));
  const first = v.host.querySelector('a');
  for (const path of ['/repo/chart.png', undefined]) {
    await v.rerender(h(ImagePeek, { path, children: link() }));
    assert.equal(v.host.querySelector('a'), first);
  }
  await v.unmount();
});
