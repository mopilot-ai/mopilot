// A terminal tab's split layout: splitting, closing, resizing and stepping focus keep every other pane's id, and a saved layout is read back only when it is one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRatio,
  closePane,
  isLeaf,
  leaf,
  paneRects,
  panesOf,
  parseLayout,
  setRatio,
  splitPane,
  stepPane,
} from '../src/lib/terminalLayout.ts';

test('splitting puts the new pane after the one split, and leaves the other panes as they were', () => {
  const one = leaf('t');
  const two = splitPane(one, 't', 'row', 'p1');
  assert.deepEqual(two, { dir: 'row', a: { pane: 't' }, b: { pane: 'p1' }, ratio: 0.5 });
  const three = splitPane(two, 'p1', 'column', 'p2');
  assert.deepEqual(panesOf(three), ['t', 'p1', 'p2']);
  assert.equal((three as any).a, (two as any).a, 'the untouched side is the same object');
  // splitting the first side keeps the second
  const left = splitPane(two, 't', 'column', 'p3');
  assert.deepEqual(panesOf(left), ['t', 'p3', 'p1']);
  assert.equal((left as any).b, (two as any).b);
  assert.equal(splitPane(three, 'nope', 'row', 'x'), three, 'a pane that is not there changes nothing');
  assert.equal(isLeaf(one), true);
  assert.equal(isLeaf(two), false);
});

test('closing a pane gives its place to its sibling; the last pane closes to nothing', () => {
  const layout = splitPane(splitPane(leaf('t'), 't', 'row', 'a'), 'a', 'column', 'b');
  assert.deepEqual(closePane(layout, 'a'), { dir: 'row', a: { pane: 't' }, b: { pane: 'b' }, ratio: 0.5 });
  // a pane deeper on the first side
  const deep = splitPane(splitPane(leaf('t'), 't', 'row', 'a'), 't', 'column', 'c');
  assert.deepEqual(closePane(deep, 'c'), { dir: 'row', a: { pane: 't' }, b: { pane: 'a' }, ratio: 0.5 });
  assert.deepEqual(closePane(layout, 'b'), { dir: 'row', a: { pane: 't' }, b: { pane: 'a' }, ratio: 0.5 });
  assert.deepEqual(closePane(layout, 't'), { dir: 'column', a: { pane: 'a' }, b: { pane: 'b' }, ratio: 0.5 });
  assert.equal(closePane(layout, 'gone'), layout);
  assert.equal(closePane(leaf('t'), 't'), null);
  assert.equal(closePane(leaf('t'), 'x')?.constructor, Object);
});

test('a divider ratio is set by its path and kept within bounds', () => {
  const layout = splitPane(splitPane(leaf('t'), 't', 'row', 'a'), 'a', 'column', 'b');
  assert.equal((setRatio(layout, '', 0.95) as any).ratio, 0.9);
  assert.equal((setRatio(layout, 'b', 0.02) as any).b.ratio, 0.1);
  assert.equal(setRatio(layout, 'a', 0.3), layout, 'a path to a pane, not a split, changes nothing');
  assert.equal(setRatio(leaf('t'), '', 0.3).constructor, Object);
  assert.equal(clampRatio(Number.NaN), 0.5);
  assert.equal(clampRatio(0.42), 0.42);
});

test('focus steps through the panes in reading order and wraps', () => {
  const layout = splitPane(splitPane(leaf('t'), 't', 'row', 'a'), 'a', 'column', 'b');
  assert.equal(stepPane(layout, 't', 1), 'a');
  assert.equal(stepPane(layout, 'b', 1), 't');
  assert.equal(stepPane(layout, 't', -1), 'b');
  assert.equal(stepPane(layout, 'gone', 1), 't');
});

test('a saved layout comes back only when it is a bounded tree of distinct pane ids', () => {
  const good = { dir: 'column', a: { pane: 'x' }, b: { dir: 'row', a: { pane: 'y' }, b: { pane: 'z' }, ratio: 7 } };
  assert.deepEqual(parseLayout(good), {
    dir: 'column',
    a: { pane: 'x' },
    b: { dir: 'row', a: { pane: 'y' }, b: { pane: 'z' }, ratio: 0.9 },
    ratio: 0.5,
  });
  assert.equal(parseLayout(null), null);
  assert.equal(parseLayout('x'), null);
  assert.equal(parseLayout({ pane: '' }), null);
  assert.equal(parseLayout({ dir: 'row', a: { pane: 'x' }, b: { pane: 'x' } }), null, 'one id twice');
  assert.equal(parseLayout({ dir: 'diagonal', a: { pane: 'x' }, b: { pane: 'y' } }), null);
  assert.equal(parseLayout({ dir: 'row', a: { pane: 'x' } }), null);
  let deep: any = { pane: 'leaf' };
  for (let i = 0; i < 10; i++) deep = { dir: 'row', a: deep, b: { pane: `p${i}` } };
  assert.equal(parseLayout(deep), null, 'too deep');
});

test('panes and dividers are placed by their share of the tab', () => {
  const layout = setRatio(splitPane(splitPane(leaf('t'), 't', 'row', 'a'), 'a', 'column', 'b'), '', 0.25);
  const { panes, dividers } = paneRects(layout);
  assert.deepEqual(panes.t, { x: 0, y: 0, w: 0.25, h: 1 });
  assert.deepEqual(panes.a, { x: 0.25, y: 0, w: 0.75, h: 0.5 });
  assert.deepEqual(panes.b, { x: 0.25, y: 0.5, w: 0.75, h: 0.5 });
  assert.deepEqual(dividers, [
    { path: '', dir: 'row', box: { x: 0, y: 0, w: 1, h: 1 }, ratio: 0.25 },
    { path: 'b', dir: 'column', box: { x: 0.25, y: 0, w: 0.75, h: 1 }, ratio: 0.5 },
  ]);
});
