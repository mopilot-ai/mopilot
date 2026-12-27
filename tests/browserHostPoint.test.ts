// The browser host's point and hit-tested locate (hostPage.cjs): a ref or a coordinate checked against the viewport, and what covers a control
// and what keeps a click on it from landing (clickLanding.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { drive, setup, tabOf } from './support/browser-host-kit.ts';

const { recentIgnored, clearIgnored } = createRequire(import.meta.url)('../electron/ignored.cjs');

test('point: a ref or a coordinate, checked against the viewport', async (t) => {
  const h = setup(t);
  const tab = tabOf(h);
  const st = { w: 800, h: 600 };
  tab.noteRefs(['[ref_1]', '[ref_2]'], '');
  tab.wc.ops.locate = (args: any) =>
    args.ref === 'ref_1' ? { x: 10, y: 20, tag: 'button', name: 'OK' } : { x: 10, y: 20, tag: 'div', name: '' };
  assert.deepEqual(await drive(t, h.tabs.point(tab, st, { ref: 'ref_1' })), { x: 10, y: 20, name: 'OK' });
  assert.deepEqual(await drive(t, h.tabs.point(tab, st, { ref: 'ref_2' })), { x: 10, y: 20 });
  assert.deepEqual(await h.tabs.point(tab, st, { coordinate: ['5', 6] }), { x: 5, y: 6 });
  // with hit, a ref also says what is in front of it and what keeps a click from landing; a point has nothing to say
  tab.wc.ops.locate = (args: any) => ({
    x: 10,
    y: 20,
    w: 5,
    h: 5,
    tag: 'button',
    name: 'OK',
    cover: args.hit ? 'dialog "Cookies"' : undefined,
    bar: args.hit ? 'covered' : undefined,
  });
  assert.deepEqual(await drive(t, h.tabs.point(tab, st, { ref: 'ref_1' }, { hit: true })), {
    x: 10,
    y: 20,
    name: 'OK',
    cover: 'dialog "Cookies"',
    bar: 'covered',
  });
  assert.deepEqual(await h.tabs.point(tab, st, { coordinate: [5, 6] }, { hit: true }), { x: 5, y: 6 });
  for (const coordinate of [undefined, [1], [1, 'x'], [1, 2, 3], 'nope'])
    await assert.rejects(h.tabs.point(tab, st, { coordinate }), { code: 'bad_args', message: 'Give a coordinate [x, y] or a ref.' });
  for (const coordinate of [
    [-1, 0],
    [0, -1],
    [800, 0],
    [0, 600],
  ])
    await assert.rejects(h.tabs.point(tab, st, { coordinate }), { code: 'outside_viewport' });
  await assert.rejects(h.tabs.point(tab, st, { coordinate: [900.4, 10] }), {
    message: '(900, 10) is outside the 800x600 viewport. Scroll first, or take a new screenshot.',
  });
});

/* ------------------------------------------------------------------ */
/* JavaScript, dialogs, files, emulation                               */
/* ------------------------------------------------------------------ */

test('locate with hit or without scrolling also reports the size and what covers the center', async (t) => {
  const h = setup(t);
  const tab = tabOf(h);
  tab.noteRef('ref_1', '');
  tab.wc.ops.locate = (args: any) => ({
    x: 10,
    y: 20,
    w: 30,
    h: 40,
    tag: 'button',
    name: 'OK',
    cover: args.hit ? '<div#overlay>' : undefined,
    bar: args.hit ? 'disabled' : undefined,
  });
  assert.deepEqual(await drive(t, h.tabs.locate(tab, 'ref_1', { hit: true })), {
    x: 10,
    y: 20,
    tag: 'button',
    name: 'OK',
    w: 30,
    h: 40,
    cover: '<div#overlay>',
    bar: 'disabled',
  });
  assert.deepEqual(tab.wc.agentCalls.at(-1).args, { ref: 'ref_1', scroll: true, hit: true });
  assert.deepEqual(await drive(t, h.tabs.locate(tab, 'ref_1', { scroll: false })), {
    x: 10,
    y: 20,
    tag: 'button',
    name: 'OK',
    w: 30,
    h: 40,
    cover: null,
    bar: null,
  });
  assert.deepEqual(tab.wc.agentCalls.at(-1).args, { ref: 'ref_1', scroll: false, hit: false });
  assert.deepEqual(await drive(t, h.tabs.locate(tab, 'ref_1')), { x: 10, y: 20, tag: 'button', name: 'OK' });
  assert.deepEqual(tab.wc.agentCalls.at(-1).args, { ref: 'ref_1' });
  // a name the page could not read is left empty, and why is recorded
  clearIgnored();
  tab.wc.ops.locate = () => ({ x: 1, y: 2, tag: 'button', name: '', nameError: 'layout gone' });
  assert.deepEqual(await drive(t, h.tabs.locate(tab, 'ref_1')), { x: 1, y: 2, tag: 'button', name: '' });
  assert.deepEqual(
    recentIgnored().map((e: any) => [e.context, e.message]),
    [['read the name of the element a browser action targets', 'layout gone']],
  );
});
