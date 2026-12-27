// The Mac's swipe between pages reaching the window's renderer, over the fake Electron harness.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';

after(() => unloadMain());

test('a swipe is sent with the pointer in the page CSS pixels', async () => {
  const h = await loadMain({});
  await h.ready();
  const w = h.windows[0];
  Object.assign(w, { getContentBounds: () => ({ x: -200, y: -50 }) });
  Object.assign(w.webContents, { getZoomFactor: () => 2 });
  w.emit('swipe', {}, 'left');
  assert.deepEqual(w.webContents.on_('app:command'), [['swipe', { direction: 'left', x: 100, y: 25 }]]);
});
