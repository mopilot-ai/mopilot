// CM-Z47: a hand-off only the user finishes (a tab held for a sign-in in the user's Chrome or in another browser host, a login sheet) raises
// the same "needs you" an approval does: one notice per hold through the app's notifier and the phone push bridge, none while the chat is in
// front, withdrawn when the hold ends, kept through the chat's approvals settling, and never carrying the site's path or page title off the Mac.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension, until } from './support/chrome-relay-kit.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools } = require('../electron/capabilities/browser/chromeTools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { installUserTurns, handOver, endHandoff } = require('../electron/capabilities/browser/userTurn.cjs');
const { needsOpen, onHold, raiseNeed, settleNeed } = require('../electron/session/needsYou.cjs');
const { recentIgnored } = require('../electron/ignored.cjs');
const { CredentialHandoff, sheetNeeds } = require('../electron/capabilities/browser/credentials.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { Notifier } = require('../electron/platform/notify.cjs');
const { createPushBridge } = require('../electron/remote/pushBridge.cjs');
const { createPhoneSteps } = require('../electron/app/phoneSteps.cjs');
const { chatRef } = require('../shared/remote/ref.mjs');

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
// a sign-in page whose address has a path and a query that must never leave the Mac
const SITE = 'https://accounts.google.com/signin/v2?return_to=%2Fsecret-org%2Fprivate-repo';

/** The app's pieces as main wires them: a real controller, notifier and push bridge, the Chrome host over the relay kit, and any other hosts. */
function world({ viewing = false, away = true, others = [] as any[], mode = 'unfocused' } = {}) {
  const x = playExtension();
  pageChrome(x);
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image }, idleMs: 600_000, busy: () => false });
  const registry = new Registry();
  registerChromeTools(registry, { tabs, grants: { ...grants, browser: 'chrome' }, confirm: async () => true });
  const records = new Map<string, any>([
    ['c', { id: 'c', meta: {}, segments: [{ kind: 'claude', nativeId: 'c', start: 0, count: null }] }],
  ]);
  const chats = {
    records,
    record: (id: string) => records.get(id),
    patchMeta: (id: string, patch: any) => {
      records.get(id).meta = { ...records.get(id).meta, ...patch };
      return true;
    },
  };
  const shown: any[] = [];
  const closed: string[] = [];
  const pushes: any[] = [];
  const idle = { ms: away ? 600_000 : 0 };
  const bridge = createPushBridge({
    remote: () =>
      ({
        devices: { list: () => [{ pairId: 'p1' }] },
        pushRequest: async (req: any) => (pushes.push(req), 'sent'),
      }) as any,
    idleMs: () => idle.ms,
  });
  const notifier = new Notifier({
    getMode: () => mode,
    isFocused: () => viewing,
    show: (m: any) => (shown.push(m), { close: () => closed.push(m.id) }),
    onBanner: bridge.onBanner,
  });
  const settled: string[] = [];
  notifier.onSettled = (chatId: string) => (settled.push(chatId), bridge.cancel(chatId));
  const sent: string[] = [];
  const controller = new ChatController({
    state: new SessionStore(),
    chats,
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    labelOf: () => 'Claude Code',
    notify: (kind: string, chatId: string, note: any) => notifier.notify(kind, chatId, note),
    retract: (chatId: string) => notifier.retract(chatId),
    chatTitle: () => 'Fix the login',
    viewing: () => viewing,
  });
  controller.send = async (_chatId: string, item: any) => void sent.push(item.text);
  const chatDeletion: any = {};
  const live: any = {
    controller,
    hostTabs: { entries: () => others.map((t: any, i: number) => [`other${i}`, t]) },
    chromeRelay: { tabs },
    chats,
    chatDeletion,
  };
  installUserTurns(live);
  const call = (name: string, args: any = {}) => registry.invoke('c', 'thread', name, args);
  const hold = async (url = SITE) => {
    await call('chrome_tabs_context_mcp');
    const { tabId } = tabs.list('c')[0].backend;
    assert.equal((await call('chrome_navigate', { tabId, url })).ok, true);
    const res = await call('chrome_request_signin', { tabId, reason: 'Sign in to continue' });
    assert.equal(res.ok, true);
    return tabs.list('c')[0];
  };
  return { tabs, registry, call, controller, notifier, settled, shown, closed, pushes, idle, sent, hold, live, chatDeletion };
}

test('CM-Z47: a tab held in the user’s Chrome raises one "needs you" naming the site and the chat, and a push that carries neither', async () => {
  const w = world();
  const tab = await w.hold();
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, 'Sign in to accounts.google.com');
  assert.equal(w.shown[0].body, 'Fix the login');
  assert.doesNotMatch(JSON.stringify(w.shown), /secret-org|private-repo|signin|return_to/, 'the path and query never reach the notice');
  // the phone: the kind and the chat's opaque handle, nothing else
  await until(() => w.pushes.length);
  assert.deepEqual(w.pushes, [{ pair: 'p1', kind: 'needsYou', ref: chatRef('p1', 'c') }]);
  // the turn ending settles the chat's approvals (none): the notice stays, and the turn's "done" does not replace it
  w.controller.setApprovals('c', []);
  w.notifier.notify('turn', 'c', { title: 'Claude Code', body: 'done' });
  assert.deepEqual(w.closed, []);
  assert.equal(w.shown.length, 1, 'no "done" over a need');
  assert.equal(w.pushes.length, 1);
  // Done withdraws it
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.equal(tab.signin, null);
  assert.deepEqual(w.closed, ['chat:c']);
});

test('CM-Z47: every end of the hold withdraws the notice, and a push still waiting for the person to leave the Mac is dropped', async () => {
  const ends: [string, (w: ReturnType<typeof world>) => unknown][] = [
    ['reply', (w) => w.controller.beforeDispatch({ chatId: 'c', item: { opts: { human: true } } })],
    ['stop', (w) => w.controller.onStopped('c')],
    ['switch', (w) => w.controller.state.publish({ chatId: 'c', patch: { pendingSwitch: { to: 'codex' } } })],
    ['delete', (w) => w.chatDeletion.onDeleted({ chatId: 'c' })],
    ['close', (w) => w.tabs.release('c')],
  ];
  for (const [name, end] of ends) {
    const w = world({ away: false });
    const tab = await w.hold();
    assert.equal(w.shown.length, 1, name);
    assert.equal(w.pushes.length, 0, `${name}: at the Mac the banner is enough, the push waits`);
    await end(w);
    await until(() => !tab.signin);
    assert.deepEqual(w.closed, ['chat:c'], name);
    assert.ok(w.settled.includes('c'), `${name}: the waiting push is cancelled`);
  }
});

test('CM-Z47: a tab that closes, or a Stop, while the call still reads the page leaves no hold behind, which nothing would end', async () => {
  const during: [string, (w: ReturnType<typeof world>, tab: any) => unknown, string][] = [
    ['close', (_w, tab) => tab.backend.emit('destroyed'), 'tab_closed'],
    ['stop', (w) => (w.registry.abortChat('c'), w.controller.onStopped('c')), 'aborted'],
  ];
  for (const [what, happens, code] of during) {
    const w = world();
    await w.call('chrome_tabs_context_mcp');
    const tab = w.tabs.list('c')[0];
    const { tabId } = tab.backend;
    // no identity provider: the page itself says whether it asks for a credential
    await w.call('chrome_navigate', { tabId, url: 'https://shop.example/signin' });
    const attach = tab.attach.bind(tab);
    /** the call has gone as far as it will: what it does after the page answered is done */
    let read: Promise<unknown> = Promise.resolve();
    tab.attach = async () => {
      const send = tab.send.bind(tab);
      const answered = new Promise((resolve) => {
        tab.send = (...a: any[]) => send(...a).finally(() => setImmediate(resolve));
      });
      if (what === 'stop') read = answered;
      await attach();
      happens(w, tab);
    };
    const res = await w.call('chrome_request_signin', { tabId, reason: 'Sign in' });
    assert.deepEqual([res.ok, res.error.code], [false, code], what);
    await read;
    assert.deepEqual([w.shown, tab.signin ?? null, needsOpen(w.live, 'c')], [[], null, false], what);
  }
});

test('CM-Z47: none while the chat is in front of the user; the hold itself stands', async () => {
  const w = world({ viewing: true });
  const tab = await w.hold();
  assert.deepEqual(w.shown, []);
  assert.deepEqual(w.pushes, []);
  assert.ok(tab.signin);
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.deepEqual(w.closed, [], 'nothing was shown, so nothing is withdrawn');
});

test('CM-Z47: a pending approval keeps its own notice when a hold ends, and a hold keeps its notice when approvals settle', async () => {
  const w = world();
  const tab = await w.hold();
  w.controller.addApproval('c', { id: 'a1', method: 'item/commandExecution/requestApproval', params: { command: 'ls' } });
  // the approval's own notice replaced the hold's (one per chat)
  const replaced = w.closed.length;
  w.controller.resolveApproval('a1');
  assert.equal(w.closed.length, replaced, 'answering an approval does not withdraw the hold’s notice');
  w.controller.addApproval('c', { id: 'a2', method: 'item/commandExecution/requestApproval', params: { command: 'ls' } });
  const again = w.closed.length;
  await w.tabs.signinDone('c', null);
  assert.equal(tab.signin, null);
  assert.equal(w.closed.length, again, 'the open approval still needs the user');
  w.controller.resolveApproval('a2');
  assert.equal(w.closed.length, again + 1);
});

test('CM-Z47: a hold on any other browser host raises and withdraws it the same way, once per hold', () => {
  const tabs = new Map<string, any>();
  const host: any = {
    where: 'inapp',
    o: { select: () => undefined },
    list: (chatId: string) => [...tabs.values()].filter((t) => t.chatId === chatId),
    endHandoffs: () => undefined,
    emit: () => undefined,
    change: () => undefined,
  };
  const w = world({ others: [host] });
  const tab: any = { id: 't1', chatId: 'c', url: 'https://example.org/a/b?c=d', backend: { isDestroyed: () => false } };
  const tab2: any = { id: 't2', chatId: 'c', url: 'https://other.example/x', backend: { isDestroyed: () => false } };
  tabs.set('t1', tab);
  tabs.set('t2', tab2);
  handOver(host, tab, { reason: 'Sign in', credential: true });
  assert.equal(w.shown.at(-1).title, 'Sign in to example.org');
  handOver(host, tab2, { reason: 'Pick the account' });
  assert.equal(w.shown.at(-1).title, 'Your turn on other.example');
  // one ends, one still waits: the notice stays
  const before = w.closed.length;
  endHandoff(host, tab, 'done');
  assert.equal(w.closed.length, before);
  endHandoff(host, tab2, 'cancelled');
  assert.equal(w.closed.length, before + 1);
  // a page with no site (a local file) is not named by its path
  tab.url = 'file:///Users/me/private/form.html';
  handOver(host, tab, { reason: 'Pick a file' });
  assert.equal(w.shown.at(-1).title, 'Your turn on this page');
  assert.equal(w.live.chats.record('c').meta.notes.at(-1).text, 'Your turn on this page on your Mac');
});

test('CM-Z47: what lists waiting chats follows the holds: the newest step while any is open, nothing after the last; a list that fails stops nothing', async () => {
  const w = world();
  const told: any[] = [];
  onHold(w.live, () => {
    throw new Error('list closed');
  });
  const off = onHold(w.live, (chatId: string, step: string | null) => told.push([chatId, step]));
  await w.hold();
  raiseNeed(w.live, 'c', 'mac-login:1', { site: 'github.com', credential: true });
  settleNeed(w.live, 'c', 'mac-login:1');
  assert.equal(await w.tabs.signinDone('c', null), true);
  assert.deepEqual(told, [
    ['c', 'Sign in to accounts.google.com'],
    ['c', 'Sign in to github.com'],
    ['c', 'Sign in to accounts.google.com'],
    ['c', null],
  ]);
  assert.equal(recentIgnored().find((e: any) => e.message === 'list closed')?.count, 4);
  off();
  raiseNeed(w.live, 'c', 'mac-signin:t9', { site: 'shop.example' });
  assert.equal(told.length, 4);
});

test('CM-Z47: a login sheet raises one notice when it opens and withdraws it when answered, in any harness’s chat', () => {
  const w = world();
  const list: any[][] = [];
  const handoff = new CredentialHandoff({ onChange: sheetNeeds(w.live, (l: any[]) => list.push(l)) });
  const { id } = handoff.ask({
    chatId: 'c',
    tabId: 't',
    origin: 'https://github.com/session?x=1',
    frameOrigin: '',
    reason: 'sign in',
    fields: [],
  });
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, 'Sign in to github.com');
  assert.doesNotMatch(JSON.stringify(w.shown), /session|x=1/);
  // a change that is not a new sheet says nothing again
  handoff.forget('none');
  assert.equal(w.shown.length, 1);
  handoff.answer(id, { action: 'decline' });
  assert.deepEqual(w.closed, ['chat:c']);
  assert.equal(list.length, 2, 'the window’s list still follows');
});

test('CM-Z47: the phone’s waiting card follows a hold in the user’s Chrome as it does one in the in-app browser', async () => {
  const w = world();
  const steps = createPhoneSteps({ live: { ...w.live, browserTabs: { list: () => [], current: () => null } } });
  assert.deepEqual(steps.waitingCards('c'), []);
  const tab = await w.hold();
  assert.deepEqual(
    steps.waitingCards('c').map((c: any) => [c.id, c.title]),
    [[`mac-signin:${tab.id}`, 'Waiting for you on your Mac: sign in to accounts.google.com']],
  );
  await w.tabs.signinDone('c', null);
  assert.deepEqual(steps.waitingCards('c'), []);
});

test('CM-Z47: a hold with no app wiring or no controller says nothing, a key held twice says it once, and a key never held settles nothing', () => {
  const hold = { site: 'a.example', credential: true };
  assert.equal(raiseNeed(undefined, 'c', 'k', hold), false);
  assert.equal(settleNeed(undefined, 'c', 'k'), false);
  const said: any[] = [];
  const live: any = { controller: { say: (...a: any[]) => said.push(a), settled: () => said.push('settled') } };
  assert.equal(raiseNeed(live, 'c', 'k', hold), true);
  assert.equal(raiseNeed(live, 'c', 'k', hold), false);
  assert.equal(said.length, 1);
  assert.equal(settleNeed(live, 'c', 'other'), false);
  assert.equal(settleNeed(live, 'c', 'k'), true);
  assert.deepEqual(said.at(-1), 'settled');
  // an app without a controller yet (early start) neither says nor fails
  const early: any = {};
  assert.equal(raiseNeed(early, 'c', 'k', hold), true);
  assert.equal(settleNeed(early, 'c', 'k'), true);
});
