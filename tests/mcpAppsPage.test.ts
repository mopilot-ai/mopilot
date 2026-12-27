// The scheme a card's page is served from, the frame that stays on it, and the permissions it never gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { Pages, pages, keepInPlace, fromCard, guarded } = require('../electron/mcpApps/page.cjs');

test('one saved page per token, its policy as a header, and everything else is not found', async () => {
  const set = new Pages({ max: 2 });
  const url = set.mount('<!DOCTYPE html><p>x</p>', "default-src 'none'", 1);
  assert.match(url, /^mopilot-app:\/\/[0-9a-f]{32}\/$/);
  const ok = set.handle({ url, method: 'GET' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-security-policy'), "default-src 'none'");
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(ok.headers.get('x-dns-prefetch-control'), 'off');
  const body = await ok.text();
  assert.match(body, /^<!DOCTYPE html><script>.*RTCPeerConnection.*<\/script><p>x<\/p>$/);
  for (const request of [
    { url: `${url}other`, method: 'GET' },
    { url: `${url}?a=1`, method: 'GET' },
    { url, method: 'POST' },
    { url: 'mopilot-app://nobody/', method: 'GET' },
  ])
    assert.equal(set.handle(request).status, 404);
  assert.match(guarded('<p>y</p>'), /^<script>/);
  set.release('https://a.example');
  set.release(3);
  assert.equal(set.mounted.size, 1);
  set.release(url);
  assert.equal(set.handle({ url, method: 'GET' }).status, 404);
});

test('before its own scripts a page loses its peer connections and the scrolling of what is around it', () => {
  class Element {
    how: unknown;
    scrollIntoView(options: object) {
      this.how = options;
    }
  }
  const window: Record<string, unknown> = { RTCPeerConnection: class {} };
  const script = /^<script>(.*)<\/script>$/.exec(guarded(''))![1];
  vm.runInNewContext(script, { window, Element, Object });
  assert.equal(window.RTCPeerConnection, undefined);
  const el = new Element();
  el.scrollIntoView({});
  assert.equal((el.how as { container: string }).container, 'nearest');
});

test('at most so many are mounted, and a window’s pages go with it', () => {
  const set = new Pages({ max: 2 });
  const first = set.mount('a', '', 1);
  set.mount('b', '', 2);
  set.mount('c', '', 1);
  assert.equal(set.handle({ url: first, method: 'GET' }).status, 404);
  set.releaseOwner(1);
  assert.equal(set.mounted.size, 1);
  assert.equal(new Pages().max, 32);
});

test('a card’s frame navigates nowhere, a frame inside it loads, and a reload releases the window’s pages', () => {
  const contents = Object.assign(new EventEmitter(), { id: 9 });
  keepInPlace(contents);
  let stopped = 0;
  const navigate = (url?: string) =>
    contents.emit('will-frame-navigate', { frame: url === undefined ? null : { url }, preventDefault: () => stopped++ });
  navigate('mopilot-app://t/');
  navigate('about:blank');
  navigate('');
  navigate();
  assert.equal(stopped, 1);
  pages.mount('a', '', 9);
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(pages.mounted.size, 1);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(pages.mounted.size, 0);
  pages.mount('a', '', 9);
  contents.emit('destroyed');
  assert.equal(pages.mounted.size, 0);
  const released: number[] = [];
  const before = pages.onRelease;
  pages.onRelease = (owner: number) => released.push(owner);
  contents.emit('render-process-gone');
  pages.onRelease = before;
  assert.deepEqual(released, [9]);
});

test('a permission asked by a card’s page is told apart by its origin or address', () => {
  assert.equal(fromCard('mopilot-app://t', undefined), true);
  assert.equal(fromCard('file://', { requestingUrl: 'mopilot-app://t/' }), true);
  assert.equal(fromCard(undefined, {}), false);
  assert.equal(fromCard('http://localhost', undefined), false);
});
