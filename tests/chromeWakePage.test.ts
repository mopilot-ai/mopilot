// The page MoPilot opens only to wake its Chrome extension (#6648): the app says so in the page's address, the page keeps the mark until the user uses it, and it goes once the extension is awake (#6737).
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { until } from './support/chrome-relay-kit.ts';
import { fakeChromeApi, memoryPairing } from './support/chrome-extension-kit.ts';
import { page as optionsPage, startOptions } from './support/extension-background/fixture.ts';
import { Sessions } from '../electron/chrome-extension/src/sessions.mjs';
import { tabOpener } from '../electron/chrome-extension/src/openTab.mjs';
import { markWakePage } from '../electron/chrome-extension/src/wakePage.mjs';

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

test('beside the user’s windows the page closes its own, and the chat’s tab opens where the user was last, behind the tab in front there', async () => {
  const { chrome, calls, log } = woken();
  chrome.windowIds.add(8);
  for (const [windowId, lastAccessed] of [
    [1, 10],
    [8, 30],
    [1, 20],
  ])
    chrome.addTab({ windowId, lastAccessed });
  const open = tabOpener(chrome, log);
  await open({ url: 'about:blank', active: false }, { chat: true });
  // a chat that has a window goes on there
  await open({ url: 'about:blank', active: false, windowId: 1 }, { chat: true });
  // that window closed meanwhile: wherever Chrome would open it
  chrome.windowIds.delete(8);
  await open({ url: 'about:blank', active: false }, { chat: true });
  assert.deepEqual(calls('tabs.create', 'tabs.remove'), [
    ['tabs.create', { url: 'about:blank', active: false, windowId: 8 }],
    ['tabs.create', { url: 'about:blank', active: false, windowId: 1 }],
    ['tabs.create', { url: 'about:blank', active: false, windowId: 8 }],
    ['tabs.create', { url: 'about:blank', active: false }],
  ]);
});

test('an older MoPilot opens the page beside the user’s tabs, where Chrome would bring one of them to the front: the chat’s tab takes its place there', async () => {
  for (const windowId of [undefined, 1]) {
    const { chrome, wake, calls, log } = woken();
    chrome.addTab({ windowId: 7 });
    chrome.addTab({ windowId: 1 });
    const props = { url: 'about:blank', active: false, ...(windowId && { windowId }) };
    await tabOpener(chrome, log)(props, { chat: true });
    assert.deepEqual(calls('tabs.create', 'tabs.remove'), [
      ['tabs.create', windowId ? props : { url: 'about:blank', active: true, windowId: 7, index: 3 }],
      ['tabs.remove', wake.id],
    ]);
  }
});

test('the extension’s own pages, and a page the user has used, leave it alone', async () => {
  const own = woken();
  await tabOpener(own.chrome, own.log)({ url: own.chrome.runtime.getURL('options.html#welcome') }, { focused: true });
  assert.deepEqual(own.calls('tabs.remove'), []);
  for (const url of ['options.html', 'options.html#pair=host', 'sidepanel.html#wake']) {
    const { chrome, wake, calls, log } = woken();
    wake.url = chrome.runtime.getURL(url);
    await tabOpener(chrome, log)({ url: 'about:blank', active: false }, { chat: true });
    assert.deepEqual(calls('tabs.create', 'tabs.remove'), [['tabs.create', { url: 'about:blank', active: false }]], url);
  }
});

test('a page that went meanwhile, or can’t be looked for or closed, never costs the chat its tab', async () => {
  // its window closed between the look and the open
  const gone = woken();
  gone.chrome.windowIds.delete(7);
  gone.chrome.tabs.remove = async () => {
    throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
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

/** The page's own side beside other tabs, with what it closed and the user's press on it. */
function besides(...others: object[]) {
  const { chrome, wake, calls } = woken();
  chrome.tabs.getCurrent = async () => wake;
  for (const t of others) chrome.addTab(t);
  const heard = new Map<string, () => void>();
  const document = { addEventListener: (type: string, f: () => void) => heard.set(type, f) };
  const hear = markWakePage({ chrome, document, history: { replaceState: mock.fn() }, location: { pathname: '/options.html' } });
  /** A tab says how far it has loaded. */
  const says = (status: string, tab: any = {}) => {
    tab.status = status;
    chrome.tabs.onUpdated.fire(tab.id, { status }, tab);
  };
  return {
    chrome,
    wake,
    hear,
    says,
    press: () => heard.get('pointerdown')!(),
    closed: () => calls('tabs.remove').map(([, id]: any[]) => id),
  };
}

test('once the extension is connected the page closes its window, if another one keeps the profile open', async () => {
  const { wake, hear, closed } = besides({ windowId: 1, status: 'complete' });
  await hear(false);
  assert.deepEqual(closed(), [], 'it still has its work to do, or something to say');
  await hear(true);
  assert.deepEqual(closed(), [wake.id]);
  // beside other tabs, as an older MoPilot opens it: Chrome would bring one to the front, and an agent's would count as one the user keeps
  const shared = besides({ windowId: 7, status: 'complete' }, { windowId: 1, status: 'complete' });
  await shared.hear(true);
  assert.deepEqual(shared.closed(), []);
});

test('alone it stays, and goes once another tab has loaded: the chat’s, opened on a slow start before the page was there', async () => {
  const { chrome, wake, hear, says, closed } = besides(
    // neither keeps the profile open: a private window, and a second page like it
    { windowId: 9, incognito: true },
    { windowId: 8, url: '', pendingUrl: fakeChromeApi().runtime.getURL('options.html#pair=host&wake=1') },
  );
  // a tab that loads before the extension is connected changes nothing
  says('complete');
  await hear(true);
  // nor does one still loading: a link to a download closes again
  const tab = chrome.addTab({ windowId: 3, status: 'loading' });
  says('loading', tab);
  await hear(true);
  assert.deepEqual(closed(), []);
  says('complete', tab);
  await until(() => closed().length > 0);
  assert.deepEqual(closed(), [wake.id]);
});

test('a page the user pressed on stays, and one Chrome can’t close now says so and tries again with the next tab', async () => {
  const used = besides({ windowId: 1 });
  used.press();
  await used.hear(true);
  assert.deepEqual(used.closed(), []);
  const warn = mock.method(console, 'warn', () => {});
  try {
    const { chrome, wake, hear, says, closed } = besides({ windowId: 1 });
    chrome.fail['tabs.remove'] = new Error('Tabs cannot be edited right now (user may be dragging a tab).');
    await hear(true);
    assert.equal(warn.mock.callCount(), 1);
    chrome.fail['tabs.remove'] = undefined;
    says('complete');
    await until(() => !chrome.tabsById.has(wake.id));
    assert.deepEqual(closed(), [wake.id, wake.id]);
  } finally {
    warn.mock.restore();
  }
});

test('the settings page hears it from the connection: it stays while MoPilot is away, and goes as it comes up', async () => {
  const p = optionsPage('#pair=host&wake=1');
  p.g.document.addEventListener = () => {};
  const own = p.chrome.addTab({ url: p.chrome.runtime.getURL('options.html#wake'), active: true });
  p.chrome.addTab({ windowId: 2 });
  Object.assign(p.chrome.tabs, { getCurrent: async () => own });
  await startOptions(p.g).ready;
  assert.ok(p.chrome.tabsById.has(own.id));
  p.chrome.reply = () => ({ status: 'connected', port: 1 });
  p.chrome.runtime.onMessage.fire({ type: 'panelEvent', event: { kind: 'status', status: 'connected' } });
  await until(() => !p.chrome.tabsById.has(own.id));
});

test('the app says so only of a page that wakes an extension it is paired with, and gives that one a window of its own', async () => {
  const opened: string[] = [];
  const pairing = memoryPairing();
  let host = true;
  const channel = new ChromeExtensionChannel({
    pairing,
    openPage: async (url: string, _chatId: string | null, { ownWindow }: { ownWindow: boolean }) => {
      assert.equal(ownWindow, /wake=1$/.test(url));
      opened.push(url.split('/options.html')[1]);
    },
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
