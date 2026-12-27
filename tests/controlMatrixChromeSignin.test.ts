// CM-Z43 to CM-Z45: a sign-in in the user's Chrome continues by itself. chrome_request_signin holds a Chrome tab for the user (userTurn.cjs),
// the hold outlives the turn, ends on the user's Done, reply, Stop, a harness switch, the tab closing or the chat leaving, and keeps the
// tab past the host's idle let-go; "Open tab" brings the held tab forward over the debugger. The registry, tools, relay, Chrome host and
// hand-off wiring are real; only the extension and Chrome are fakes on loopback (tests/support/chrome-relay-kit.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension, until, tick } from './support/chrome-relay-kit.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools, TOOLS } = require('../electron/capabilities/browser/chromeTools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { installUserTurns } = require('../electron/capabilities/browser/userTurn.cjs');
const { registerAgentTabs } = require('../electron/capabilities/browser/agentTabs.cjs');
const { browserHostEntries } = require('../electron/capabilities/browser/browserHostList.cjs');
const { SURFACES } = require('../electron/capabilities/mcp/toolTiers.cjs');
const { CHROME_HOST } = require('../shared/browser.mjs');

const relays: any[] = [];
after(() => {
  for (const r of relays) r.stop();
});

const image: any = {
  isEmpty: () => false,
  toBitmap: () => Buffer.from([255, 255, 255, 255]),
  resize: () => image,
  toJPEG: () => Buffer.from('jpeg'),
  getSize: () => ({ width: 800, height: 600 }),
};
const grants = {
  anchor: () => 'ask',
  peek: () => 'ok',
  require: async () => undefined,
  riskOf: () => ({ level: 'normal' }),
  act: async () => undefined,
};
const SITE = 'https://accounts.google.com/signin';

/** A chat store with the two calls the hand-off lines use. */
function store() {
  const records = new Map<string, any>([['c', { id: 'c', meta: {} }]]);
  return {
    records,
    record: (id: string) => records.get(id),
    patchMeta: (id: string, patch: any) => {
      const r = records.get(id);
      if (!r) return false;
      r.meta = { ...r.meta, ...patch };
      return true;
    },
    notes: () => (records.get('c').meta.notes ?? []) as any[],
  };
}

/** The tools as main registers them over a real Chrome host, with the hand-offs wired to a controller the test drives. */
function world({ idleMs = 600_000, others = [] as any[] } = {}) {
  const x = playExtension();
  pageChrome(x);
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 10_000, commandMs: 10_000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image }, idleMs, busy: () => false });
  const registry = new Registry();
  // Chrome's own site table, as main registers the tools with (its refusals name Chrome)
  registerChromeTools(registry, { tabs, grants: { ...grants, browser: 'chrome' }, confirm: async () => true });
  const chats = store();
  const sent: string[] = [];
  const controller: any = {
    state: { get: () => ({}), publish: () => undefined },
    send: async (_chatId: string, item: any) => void sent.push(item.text),
  };
  const chatDeletion: any = {};
  const live: any = {
    controller,
    hostTabs: { entries: () => others.map((t: any, i: number) => [`other${i}`, t]) },
    chromeRelay: { tabs },
    chats,
    chatDeletion,
  };
  installUserTurns(live);
  const call = async (name: string, args: any = {}, chatId = 'c') => registry.invoke(chatId, 'thread', name, args);
  const text = (res: any) => String(res.error?.message ?? res.content?.[0]?.text ?? '');
  /** Opens the chat's first tab on `url`; returns Chrome's tab id. */
  const open = async (url = SITE) => {
    await call('chrome_tabs_context_mcp');
    const { tabId } = tabs.list('c')[0].backend;
    const res = await call('chrome_navigate', { tabId, url });
    assert.equal(res.ok, true, text(res));
    return tabId as number;
  };
  /** Hands the first tab to the user; returns the tab and Chrome's id. */
  const hold = async (url = SITE) => {
    const tabId = await open(url);
    const res = await call('chrome_request_signin', { tabId, reason: 'Sign in to continue' });
    assert.equal(res.ok, true, text(res));
    return { tabId, tab: tabs.list('c')[0], res };
  };
  return { x, relay, tabs, registry, chats, controller, chatDeletion, live, sent, call, text, open, hold };
}

test('CM-Z43: chrome_request_signin holds a Chrome tab for the user and returns at once; the agent cannot act in it until the user is done', async () => {
  const w = world();
  const { tabId, tab, res } = await w.hold();
  assert.match(w.text(res), new RegExp(`^Handed ${tabId} to the user \\("Sign in to accounts\\.google\\.com"\\)\\. End your turn now\\.`));
  assert.ok(tab.signin, 'the tab is the user’s');
  assert.deepEqual(
    w.chats.notes().map((n) => [n.text, n.done]),
    [['Finish signing in to accounts.google.com in Chrome', false]],
    'the chat’s line says Chrome, not this Mac',
  );
  // the hold outlives the turn: the turn's end neither ends it nor closes the tab
  await w.tabs.turnEnded('c');
  assert.ok(tab.signin);
  assert.equal(w.tabs.list('c').length, 1);
  // agent input to the held tab is refused, and it cannot be handed over twice
  const read = await w.call('chrome_read_page', { tabId });
  assert.equal(read.ok, false);
  assert.equal(read.error.code, 'signin_pending');
  assert.match(read.error.message, /It is the user's turn on \d+/);
  assert.equal((await w.call('chrome_request_signin', { tabId })).error.code, 'busy');
  // another tab of the chat is still the agent's
  assert.equal((await w.call('chrome_tabs_create_mcp')).ok, true);
});

test('CM-Z43: the tool is in the deferred chrome_page group, not the core, and its description is short', () => {
  const { chrome, chrome_page: page } = SURFACES.browser.groups;
  assert.ok(page.tools.includes('chrome_request_signin'));
  assert.equal(chrome.tools.includes('chrome_request_signin'), false);
  assert.ok(TOOLS.request_signin.description.length < 330, `${TOOLS.request_signin.description.length} characters`);
  assert.deepEqual(TOOLS.request_signin.required, ['tabId']);
});

test('CM-Z43: a password field or a bot check in the user’s Chrome refuses with the hand-off tool as the way on', async () => {
  const w = world();
  const tabId = await w.open('https://shop.example/login');
  // the page agent reads the focused field as a password box
  w.tabs.intent = async () => ({ secret: true, name: 'Password' });
  const typed = await w.call('chrome_computer', { action: 'type', text: 'hunter2', tabId });
  assert.equal(typed.ok, false);
  assert.match(
    typed.error.message,
    /agents never type passwords\. Call request_signin so the user signs in themselves on this Chrome tab\./,
  );
  assert.match(typed.error.message, /next: Call request_signin so the user signs in themselves\./);
  assert.doesNotMatch(typed.error.message, /browser_request|Ask the user in chat/);
  w.tabs.intent = async () => ({ botCheck: true, name: 'I am not a robot' });
  const clicked = await w.call('chrome_computer', { action: 'left_click', coordinate: [5, 5], tabId });
  assert.match(clicked.error.message, /Call request_signin with the reason "Complete the CAPTCHA"/);
  assert.match(clicked.error.message, /End your turn now\./);
  assert.doesNotMatch(clicked.error.message, /browser_request/);
});

test('CM-Z44: Done, a reply, Stop, a harness switch, the tab closing, the chat’s deletion or archive each end the hold, and the line says how', async () => {
  const cases: [string, (w: ReturnType<typeof world>, tabId: number) => unknown, string][] = [
    ['done', (w) => w.tabs.signinDone('c', null), 'done'],
    ['replied', (w) => w.controller.beforeDispatch({ chatId: 'c', item: { opts: { human: true } } }), 'replied'],
    ['stopped', (w) => w.controller.onStopped('c'), 'stopped'],
    ['switched', (w) => w.controller.state.publish({ chatId: 'c', patch: { pendingSwitch: { to: 'codex' } } }), 'switched'],
    ['closed', (w, tabId) => w.x.connections[0].event('chrome.tabs.onRemoved', tabId), 'closed'],
    ['deleted', (w) => w.chatDeletion.onDeleted({ chatId: 'c' }), 'deleted'],
    ['archived', (w) => w.tabs.release('c'), 'stopped'],
  ];
  for (const [name, end, how] of cases) {
    const w = world();
    const { tabId, tab } = await w.hold();
    await end(w, tabId);
    await until(() => !tab.signin);
    assert.equal(w.chats.notes().at(-1).done, true, name);
    assert.equal(w.chats.notes().at(-1).how, how, name);
  }
  // a message typed by the system, not the user, leaves the hold
  const w = world();
  const { tab } = await w.hold();
  w.controller.beforeDispatch({ chatId: 'c', item: { opts: {} } });
  w.controller.beforeDispatch({ chatId: 'other', item: { opts: { human: true } } });
  assert.ok(tab.signin);
});

test('CM-Z44: Done sends "Done on <site>" into the chat through its harness; a second Done finds nothing held', async () => {
  const w = world();
  await w.hold();
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.deepEqual(w.sent, ['Done on accounts.google.com']);
  assert.equal(await w.tabs.signinDone('c', null), false);
  assert.equal(w.sent.length, 1);
});

test('CM-Z44: every browser host in main’s one list hears the end, and a host that fails never keeps another’s hold', async () => {
  const heard: any[] = [];
  const quiet = { endHandoffs: (chatId: string, how: string) => heard.push([chatId, how]), list: () => [] };
  const broken = {
    endHandoffs: () => {
      throw new Error('host closing');
    },
  };
  const w = world({ others: [broken, quiet] });
  const { tab } = await w.hold();
  w.controller.onStopped('c');
  assert.equal(tab.signin, null);
  assert.deepEqual(heard, [['c', 'stopped']]);
  // the list as main builds it: this Mac's, the Hosts', the user's Chrome last
  const entries = browserHostEntries({
    browserTabs: { id: 'local' },
    hostTabs: {
      entries: () => [
        ['local', { id: 'local' }],
        ['h1', { id: 'h1' }],
      ],
    },
    chromeRelay: { tabs: w.tabs },
  });
  assert.deepEqual(
    entries.map(([id]) => id),
    ['local', 'h1', CHROME_HOST],
  );
  assert.deepEqual(
    browserHostEntries({ browserTabs: { id: 'local' }, hostTabs: null, chromeRelay: null }).map(([id]) => id),
    ['local'],
  );
  assert.deepEqual(browserHostEntries({ hostTabs: null, chromeRelay: null }), []);
  assert.deepEqual(browserHostEntries({ hostTabs: null, chromeRelay: { tabs: null } }), [], 'a host with no tabs yet is left out');
});

test('CM-Z44: a list of hosts that can’t be read (the app is closing) keeps no tab from being handed over and back', async () => {
  const w = world();
  w.live.hostTabs.entries = () => {
    throw new Error('closing');
  };
  const { tab } = await w.hold();
  assert.ok(tab.signin);
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.equal(tab.signin, null);
});

test('CM-Z44: an extension that restarts keeps the hold (the user’s Done, reply and Stop still end it); a tab it no longer has ends it', async () => {
  // the extension's worker restarted: the connection drops and resumes, the tab waits for the next connection
  const w = world();
  const { tab } = await w.hold();
  const link = w.relay.link('c');
  link.resumable = true;
  w.x.connections[0].close();
  await until(() => !w.relay.link('c'));
  assert.ok(tab.signin, 'the hold stays while the extension is away');
  assert.equal(w.chats.notes().at(-1).done, false);
  // nothing to reach, nothing stuck: the user's Done ends it and the chat goes on
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.deepEqual(w.sent, ['Done on accounts.google.com']);
  assert.equal(tab.signin, null);

  // the extension comes back without the tab: its hold ends with it
  const v = world();
  const held = await v.hold();
  v.relay.link('c').resumable = true;
  v.x.connections[0].close();
  await until(() => !v.relay.link('c'));
  assert.ok(held.tab.signin);
  await v.relay.connect('c');
  await until(() => !held.tab.signin);
  assert.equal(v.chats.notes().at(-1).how, 'closed');

  // a connection that is gone for good takes its tabs, and their holds
  const u = world();
  const gone = await u.hold();
  u.x.connections[0].close();
  await until(() => !gone.tab.signin);
  assert.equal(u.chats.notes().at(-1).how, 'closed');
  assert.equal(await u.tabs.signinDone('c', null), false, 'nothing is left to be done');
  // and the chat is not stuck: it asks Chrome for a new group
  assert.equal((await u.call('chrome_tabs_context_mcp')).ok, true);
});

test('CM-Z45: a held tab stays in Chrome past the host’s idle let-go; once the hold ends the usual let-go closes it', async () => {
  const w = world({ idleMs: 40 });
  const { tab } = await w.hold();
  await w.tabs.turnEnded('c');
  await tick(200);
  assert.equal(w.tabs.list('c').length, 1, 'idle let-go left the held tab');
  assert.ok(tab.signin);
  assert.equal(
    w.x.chrome.log.some(([m]) => m === 'chrome.tabs.remove'),
    false,
  );
  // an archive lets go of it at once (the hold ends with the chat)
  assert.equal(await w.tabs.signinDone('c', null), true);
  await until(() => w.x.chrome.log.some(([m]) => m === 'chrome.tabs.remove'));
  assert.equal(w.tabs.list('c').length, 0);
});

test('CM-Z45: Open tab brings the held tab to the front over the debugger for that one command, and opens no second copy', async () => {
  const w = world();
  const { tabId } = await w.hold();
  await w.tabs.turnEnded('c');
  const before = w.x.chrome.log.length;
  assert.equal(await w.tabs.showHeld('c', null), true);
  await until(() => !w.x.chrome.attached.has(tabId));
  const sent = w.x.chrome.log.slice(before).map(([m, p]) => (m === 'chrome.debugger.sendCommand' ? p[1] : m));
  const front = sent.indexOf('Page.bringToFront');
  assert.ok(sent.indexOf('chrome.debugger.attach') >= 0 && sent.indexOf('chrome.debugger.attach') < front, sent.join());
  assert.ok(sent.lastIndexOf('chrome.debugger.detach') > front, sent.join());
  assert.equal(w.x.chrome.attached.has(tabId), false, 'the debugger is let go again');
  assert.equal(
    w.x.chrome.log.some(([m]) => m === 'chrome.tabs.create'),
    false,
    'no new tab',
  );
  assert.equal(w.tabs.list('c').length, 1);
  assert.ok(w.tabs.list('c')[0].signin, 'the hold stays until the user says done');
  // nothing held, nothing to show
  await w.tabs.signinDone('c', null);
  assert.equal(await w.tabs.showHeld('c', null), false);
  assert.equal(await w.tabs.showHeld('nobody', null), false);
});

test('CM-Z45: Open tab that Chrome refuses lets the debugger go and says so; the pane’s IPC reaches the Chrome host by its key', async () => {
  const w = world();
  const { tabId, tab } = await w.hold();
  await w.tabs.turnEnded('c');
  const handlers = new Map<string, Function>();
  const local = { chats: new Map(), list: () => [] as any[], endHandoffs: () => 0 };
  registerAgentTabs({
    ipcMain: { handle: (name: string, fn: Function) => handlers.set(name, fn) } as any,
    tabs: () => local as any,
    entries: () => [
      ['local', local as any],
      [CHROME_HOST, w.tabs],
    ],
    grants: () => grants,
    broadcast: () => undefined,
    stop: async () => undefined,
    defer: () => undefined,
  });
  const key = JSON.stringify(['host', CHROME_HOST, tab.id]);
  assert.equal(await handlers.get('browser:signinOpen')!({}, 'c', key), true);
  assert.equal(await handlers.get('browser:signinOpen')!({}, 'c', 'tab_nope'), false, 'a key for a tab the local host lacks');
  assert.equal(await handlers.get('browser:signinOpen')!({}, '', key), false);
  const gone = JSON.stringify(['host', 'gone', tab.id]);
  assert.equal(await handlers.get('browser:signinOpen')!({}, 'c', gone), false, 'a key for a Host that is not there');
  // the pane's view lists the held Chrome tab (only a held one), with its Host and the hold's start
  const view = handlers.get('browser:agentTabs')!({});
  assert.deepEqual(
    view.c.map((t: any) => [t.tabId, t.tabKey, t.hostId, t.signin.credential, typeof t.signin.since]),
    [[tab.id, key, CHROME_HOST, true, 'number']],
  );
  // Done through the same key
  w.x.chrome.cdp['Page.bringToFront'] = new Error('no such tab');
  await assert.rejects(w.tabs.showHeld('c', null), /no such tab/);
  await until(() => !w.x.chrome.attached.has(tabId));
  assert.equal(await handlers.get('browser:signinDone')!({}, 'c', key, true), true);
  assert.equal(tab.signin, null);
  // a tab no longer held is not listed
  assert.deepEqual(handlers.get('browser:agentTabs')!({}), {});
});

test('CM-Z45: a chat’s hold line is a chat note (every window, harness and phone), written when handed over and rewritten when it ends', async () => {
  const w = world();
  await w.hold();
  const [note] = w.chats.notes();
  assert.equal(note.kind, 'handoff');
  assert.equal(note.site, 'accounts.google.com');
  assert.equal(note.reason, 'Sign in to continue');
  w.controller.onStopped('c');
  assert.equal(w.chats.notes().length, 1, 'rewritten in place by its id');
  assert.equal(w.chats.notes()[0].text, 'Hand-off on accounts.google.com ended');
});
