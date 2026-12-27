// The window's docked state (src/lib/docked.ts): "off" counts once the page has its width again, not when the message arrives.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { isDocked, onDocked, setDocked, windowDocked } from '../src/lib/docked.ts';

const size = (width: number) => ((window as any).innerWidth = width);
const zoom = (by: number) => ((window as any).devicePixelRatio = by);
const resize = (width: number) => (size(width), window.dispatchEvent(new (window as any).Event('resize')));
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  setDocked(false);
  size(1500);
  zoom(1);
});
afterEach(() => mock.timers.reset());

test('back in its place with the page at its width: the panels show at once', () => {
  windowDocked(true);
  assert.equal(isDocked(), true);
  resize(520);
  resize(1500);
  windowDocked(false);
  assert.equal(isDocked(), false);
});

test('told before the page has its new size, the window counts as docked until the size is there', () => {
  let changes = 0;
  const off = onDocked(() => void changes++);
  windowDocked(true);
  resize(520);
  windowDocked(false);
  assert.equal(isDocked(), true, 'shown now, the panels would be fitted to the small window');
  resize(900);
  assert.equal(isDocked(), true, 'still on its way');
  resize(1500);
  assert.equal(isDocked(), false);
  mock.timers.tick(1000);
  resize(1400);
  assert.equal(changes, 2, 'docked and back, once each');
  off();
});

test('a window that comes back smaller than it was shows its panels after a moment', () => {
  windowDocked(true);
  resize(520);
  windowDocked(false);
  resize(1100);
  assert.equal(isDocked(), true);
  mock.timers.tick(500);
  assert.equal(isDocked(), false);
});

test('on a busy machine the size comes late: the window counts as docked until then, but not for good', () => {
  windowDocked(true);
  resize(520);
  windowDocked(false);
  mock.timers.tick(3000);
  assert.equal(isDocked(), true, 'the pane would be fitted to the small window, and stay that narrow');
  resize(1500);
  assert.equal(isDocked(), false);
  windowDocked(true);
  resize(520);
  windowDocked(false);
  mock.timers.tick(5000);
  assert.equal(isDocked(), false, 'a size that never comes');
});

test('zoomed while docked, the same window is fewer pixels wide and still back in its place', () => {
  windowDocked(true);
  zoom(1.1);
  resize(473);
  resize(1363);
  windowDocked(false);
  assert.equal(isDocked(), false);
});

test('docked again before the size came back: it stays docked, and the width to wait for is still the one from before', () => {
  windowDocked(true);
  resize(520);
  windowDocked(false);
  windowDocked(true);
  mock.timers.tick(1000);
  assert.equal(isDocked(), true, 'the wait ended with the new docking');
  windowDocked(false);
  assert.equal(isDocked(), true);
  resize(1500);
  assert.equal(isDocked(), false);
});
