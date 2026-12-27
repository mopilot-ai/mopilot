// The page MoPilot opens only to wake its Chrome extension (#6648): the app says so in the page's address, the page keeps the mark until the user uses it, and a chat's tab then takes its place.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { until } from './support/chrome-relay-kit.ts';
import { fakeChromeApi, memoryPairing } from './support/chrome-extension-kit.ts';
import { page as optionsPage, startOptions } from './support/extension-background/fixture.ts';
import { Sessions } from '../electron/chrome-extension/src/sessions.mjs';
import { tabOpener } from '../electron/chrome-extension/src/openTab.mjs';

const { ChromeExtensionChannel } = createRequire(import.meta.url)('../electron/capabilities/browser/chromeExtension.cjs');
const stops: (() => void)[] = [];
after(() => stops.forEach((s) => s()));

/** The user's Chrome with the page that woke the extension in a window of its own, in front. */
function woken() {
  const chrome: any = fakeChromeApi();
  chrome.windowIds.add(7);
  const wake = chrome.addTab({ url: chrome.runtime.getURL('options.html#wake'), windowId: 7, index: 3, active: true });
  const logged: string[] = [];
  const log = (what: string) => logged.push(what);
  const calls = (...names: string[]) => chrome.log.filter(([name]: any[]) => names.includes(name));
  return { chrome, wake, log, logged, calls };
}

test('a chat’s first tab opens where the page that woke the extension is, before that page closes', async () => {
  const { chrome, wake, calls, log, logged } = woken();
  const sessions: any = new Sessions({ chrome, send: () => {}, log, storage: null });
  await sessions.open('a', {});
  const tab = await sessions.command('a', 'chrome.tabs.create', [{}], 0);
  // in this order: closed first, the page would take its window, the profile and the extension with it
  assert.deepEqual(calls('tabs.create', 'tabs.remove'), [
    ['tabs.create', { url: 'about:blank', active: true, windowId: 7, index: 3 }],
    ['tabs.remove', wake.id],
  ]);
  assert.equal(sessions.owner.get(tab.id), 'a');
  assert.ok(chrome.windowIds.has(7));
  // the chat's next tab goes where the chat is, quietly
  await sessions.command('a', 'chrome.tabs.create', [{}], 0);
  assert.deepEqual(calls('tabs.create').at(-1), ['tabs.create', { url: 'about:blank', active: false, windowId: 7 }]);
  assert.deepEqual(logged, []);
});

test('the page is known before it could mark itself: the background connects first on a slow start', async () => {
  for (const [url, pendingUrl] of [
    ['options.html#pair=host&wake=1'],
    ['options.html#pair=mopilot-claim%3A1%3A9%3Atok&wake=1'],
    ['', 'options.html#pair=host&wake=1'],
  ]) {
    const { chrome, wake, calls, log } = woken();
    const at = (page?: string) => page && chrome.runtime.getURL(page);
    Object.assign(wake, { url: at(url) ?? url, pendingUrl: at(pendingUrl) });
    await tabOpener(chrome, log)({ url: 'about:blank', active: false }, { chat: true });
    assert.deepEqual(calls('tabs.remove'), [['tabs.remove', wake.id]], `${url} ${pendingUrl}`);
  }
});

test('a chat with a window of its own keeps its tabs there, and the page goes all the same', async () => {
  const { chrome, wake, calls, log } = woken();
  await tabOpener(chrome, log)({ url: 'about:blank', active: false, windowId: 1 }, { chat: true });
  assert.deepEqual(calls('tabs.create', 'tabs.remove'), [
    ['tabs.create', { url: 'about:blank', active: false, windowId: 1 }],
    ['tabs.remove', wake.id],
  ]);
});

test('the extension’s own pages, and a page the user has used, leave it alone', async () => {
  const { chrome, wake, calls, log } = woken();
  const open = tabOpener(chrome, log);
  await open({ url: chrome.runtime.getURL('options.html#welcome') }, { focused: true });
  for (const url of ['options.html', 'options.html#pair=host', 'sidepanel.html#wake']) {
    wake.url = chrome.runtime.getURL(url);
    await open({ url: 'about:blank', active: false }, { chat: true });
  }
  assert.deepEqual(calls('tabs.remove'), []);
  assert.deepEqual(calls('tabs.create').at(-1), ['tabs.create', { url: 'about:blank', active: false }]);
});

test('a page that went meanwhile, or can’t be looked for or closed, never costs the chat its tab', async () => {
  // its window closed between the look and the open
  const gone = woken();
  gone.chrome.windowIds.delete(7);
  gone.chrome.tabs.remove = async () => {
    throw new Error('No tab with that id.');
  };
  const tab = await tabOpener(gone.chrome, gone.log)({ url: 'about:blank', active: false }, { chat: true });
  assert.equal(tab.windowId, 1);
  assert.deepEqual(gone.logged, ['open a tab where the page that woke the extension is', 'close the page that woke the extension']);
  // Chrome doesn't list its tabs
  const mute = woken();
  mute.chrome.tabs.query = async () => {
    throw new Error('Tabs cannot be queried right now.');
  };
  assert.ok(await tabOpener(mute.chrome, mute.log)({ url: 'about:blank', active: false }, { chat: true }));
  assert.deepEqual(mute.logged, ['look for the page that woke the extension']);
});

test('the page says it only woke the extension until the user does something on it, also after a reload', async () => {
  for (const hash of ['#pair=host&wake=1', '#wake']) {
    for (const used of ['pointerdown', 'keydown']) {
      const p = optionsPage(hash);
      const heard = new Map<string, () => void>();
      p.g.document.addEventListener = (type: string, f: () => void) => heard.set(type, f);
      await startOptions(p.g).ready;
      const address = () => p.history.replaceState.mock.calls.at(-1)?.arguments[2];
      assert.equal(address(), '/options.html#wake', hash);
      heard.get(used)!();
      assert.equal(address(), '/options.html', used);
    }
  }
  // opened to pair, or by the user: it has something to say, and stays
  for (const hash of ['#pair=host', '']) {
    const p = optionsPage(hash);
    p.g.document.addEventListener = mock.fn();
    await startOptions(p.g).ready;
    assert.equal(p.g.document.addEventListener.mock.callCount(), 0);
  }
});

test('the app says so only of a page that wakes an extension it is paired with', async () => {
  const opened: string[] = [];
  const pairing = memoryPairing();
  let host = true;
  const channel = new ChromeExtensionChannel({
    pairing,
    openPage: async (url: string) => opened.push(url.split('/options.html')[1]),
    hostRoute: () => host,
    port: 0,
    connectMs: 40,
    graceMs: 0,
  });
  stops.push(() => channel.stop());
  const step = async () => {
    await assert.rejects(channel.connect('c'));
    return opened.splice(0);
  };
  // not paired yet: the page tells the user what to do
  assert.deepEqual(await step(), ['#pair=host']);
  pairing.markPaired();
  assert.deepEqual(await step(), ['#pair=host&wake=1']);
  host = false;
  assert.match((await step())[0], /^#pair=mopilot-claim%3A1%3A\d+%3A[\w-]+&wake=1$/);
  // the user's own Connect in Settings opens it to be read
  host = true;
  await channel.pair();
  await until(() => opened.length === 1);
  assert.deepEqual(opened, ['#pair=host']);
});
