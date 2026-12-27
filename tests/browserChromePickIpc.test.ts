// IPC for "Chrome tab" in the composer (electron/app/ipc/browserChromePick.cjs): the chat's canonical id, the answer as it is, and the window back in front once a tab is picked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
// what the window is told of a pick (ChromePick)
import '../src/lib/native/contracts/browser.ts';

const require = createRequire(import.meta.url);
const { register, registeredBy } = require('../electron/app/ipc/browserChromePick.cjs');

/** main around the module: a Chrome service whose requests answer with `answer`, and one window that records what is done to it. */
function main(answer: any) {
  const handlers = new Map<string, any>();
  const did: string[] = [];
  const window: any = { isDestroyed: () => false, isMinimized: () => false };
  for (const name of ['restore', 'show', 'focus']) window[name] = () => did.push(name);
  const asked: string[] = [];
  const cancelled: string[] = [];
  const shares = {
    capable: () => true,
    chats: () => [],
    pick: async (id: string) => (asked.push(id), answer),
    cancel: (id: string) => (cancelled.push(id), id === 'chat' || id === 'new:7'),
    // no window's draft holds a tab yet
    host: { list: () => [] },
    // the extension holds tabs for a new chat once a test says so
    relay: { peer: null as any, link: () => ({}) },
    picked: new Map(),
  };
  /** the page that asks */
  const sender = Object.assign(new EventEmitter(), { id: 7 });
  const windows = { window };
  register(
    { handle: (name: string, fn: any) => handlers.set(name, fn) },
    {
      live: {
        controller: { chatOf: (id: string) => (id === 'native' ? 'chat' : id) },
        controllerPlans: {
          snapshot: () => ({ plan: { bu: 'mopilot-chrome' } }),
          fresh: (kind: string) => ({
            plan: { bu: kind === 'codex' ? 'codex-browser-plugin' : 'mopilot-chrome' },
            tools: ['chrome_navigate'],
          }),
        },
        chromeRelay: {
          kind: 'extension',
          relay: { status: () => ({ paired: true, connected: true }) },
          tabs: { shares },
          toolsOn: () => true,
        },
      },
      app: { focus: (o: any) => did.push(`app ${o.steal}`) },
      BrowserWindow: { fromWebContents: (from: any) => (from === sender ? windows.window : null) },
    },
  );
  const invoke = (name: string, ...args: any[]) => handlers.get(name)({ sender }, ...args);
  const holds = () => (shares.relay.peer = { can: (name: string) => name === 'tab-drafts-v1' });
  return { did, window, windows, asked, cancelled, sender, invoke, holds };
}

test('CM-Z65: a picked tab brings the window it was asked from back, whatever state it is in', async () => {
  assert.equal(registeredBy, 'browser');
  const tab = { id: 7, hostId: 'tab_1', title: 'Draft', site: 'example.org', url: 'https://example.org/' };
  const m = main({ how: 'shared', tab });
  assert.deepEqual(await m.invoke('browser:pickChromeTab', 'native'), { tab });
  assert.deepEqual([m.asked, m.did], [['chat'], ['show', 'focus', 'app true']]);
  m.did.length = 0;
  m.window.isMinimized = () => true;
  await m.invoke('browser:pickChromeTab', 'chat');
  assert.deepEqual(m.did, ['restore', 'show', 'focus', 'app true']);
  // the window closed while the user was in Chrome
  m.did.length = 0;
  m.window.isDestroyed = () => true;
  await m.invoke('browser:pickChromeTab', 'chat');
  m.windows.window = null;
  assert.deepEqual(await m.invoke('browser:pickChromeTab', 'chat'), { tab });
  assert.deepEqual(m.did, []);
});

test('CM-Z65: nothing picked leaves the user where they are, and a pick is called off by its chat', async () => {
  const m = main({ how: 'declined' });
  assert.deepEqual(await m.invoke('browser:pickChromeTab', 'chat'), {});
  assert.deepEqual(await m.invoke('browser:pickChromeTab', null, 'claude'), { later: true });
  assert.deepEqual(await m.invoke('browser:pickChromeTab', '', 'codex'), { why: 'other' }, 'by the harness it will run on');
  assert.deepEqual([m.asked, m.did], [['chat'], []]);
  assert.deepEqual([m.invoke('browser:cancelChromePick', 'native'), m.invoke('browser:cancelChromePick', 'other')], [true, false]);
});

test('CM-Z67: a new chat’s pick is its window’s: asked, called off and ended with that page', async () => {
  const tab = { id: 7, hostId: 'tab_1', title: 'Draft', site: 'example.org', url: 'https://example.org/' };
  let answer = (_: any) => {};
  const m = main(new Promise((r) => (answer = r)));
  assert.equal(m.invoke('browser:chromePickAtOnce'), false);
  m.holds();
  assert.equal(m.invoke('browser:chromePickAtOnce'), true);
  const picked = m.invoke('browser:pickChromeTab', null, 'claude');
  assert.deepEqual([m.asked, m.invoke('browser:cancelChromePick', null)], [['new:7'], true]);
  m.sender.emit('destroyed');
  assert.deepEqual(m.cancelled, ['new:7', 'new:7']);
  answer({ how: 'shared', tab });
  assert.deepEqual([await picked, m.did], [{ tab }, ['show', 'focus', 'app true']]);
});

test('CM-Z68: a tab goes back by the id its chip names, and nothing else does', async () => {
  const m = main({});
  assert.equal(await m.invoke('browser:giveBackChromeTab', { id: 7 }), false);
  assert.equal(await m.invoke('browser:giveBackChromeTab', 'tab_1'), false, 'no message waits with it');
});

test('CM-Z65: the pick ends with the page it was asked from: a chip nobody would see brings no tab into the chat', async () => {
  let answer = (_: any) => {};
  const m = main(new Promise((r) => (answer = r)));
  const picked = m.invoke('browser:pickChromeTab', 'chat');
  m.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  m.sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  assert.deepEqual(m.cancelled, []);
  for (const [i, end] of ['did-start-navigation', 'render-process-gone', 'destroyed'].entries()) {
    m.sender.emit(end, { isMainFrame: true, isSameDocument: false });
    assert.equal(m.cancelled.length, i + 1, end);
  }
  answer({ how: 'declined' });
  assert.deepEqual(await picked, {});
  assert.deepEqual(m.sender.eventNames(), [], 'nothing is left listening');
});
