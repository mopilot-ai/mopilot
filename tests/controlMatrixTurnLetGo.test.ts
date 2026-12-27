// The control matrix's cases of a new turn that starts while the last one still lets go of what it held (docs/control-plane/matrix.md,
// group N; #6503): its calls act only once that is done, on every surface and every way in. The Registry, the turn ledger, the tokens, the browser tools with their tabs, the Chrome
// relay, the desktop lock and the Codex plugin's backend are the real modules; Chrome, the pages and the helper are fakes.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deferred } from './support/async-scenarios.ts';
import { drive, setup } from './support/browser-host-kit.ts';
import { pageChrome, playExtension, tick } from './support/chrome-relay-kit.ts';
import { rig } from './support/computer-use-setup-rig.ts';

export const GUARDS = ['electron/', 'shared/'];
const require = createRequire(import.meta.url);
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { TurnTokens } = require('../electron/capabilities/contract/turnTokens.cjs');
const { turnLedger } = require('../electron/capabilities/turnEnd.cjs');
const { ComputerUse } = require('../electron/capabilities/tools/computer.cjs');
const { DesktopControl } = require('../electron/capabilities/tools/desktop.cjs');
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools } = require('../electron/capabilities/browser/chromeTools.cjs');
const { createBrowserTools } = require('../electron/capabilities/browser/hostTools.cjs');
const { installUserTurns } = require('../electron/capabilities/browser/userTurn.cjs');
const { IabBackend } = require('../electron/capabilities/browser/iabBackend.cjs');

const relays: any[] = [];
after(() => relays.forEach((r) => r.stop()));
const grants = {
  anchor: () => 'ask',
  peek: () => 'ok',
  require: async () => undefined,
  riskOf: () => ({ level: 'normal' }),
  act: async () => undefined,
};

/** Lets everything that is ready run; no clock moves. */
const settle = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** A chat on the real registry and ledger, wired as electron/app/sessions.cjs does; `letGo`: what its turn end does. */
function chat(letGo: (chatId: string) => unknown) {
  const registry = new Registry();
  const ledger = turnLedger({
    steps: [letGo],
    abortChat: (chatId: string, why: string) => registry.abortChat(chatId, why),
    retire: (chatId: string, thread: string | null) => registry.turns.retireTurn(chatId, thread),
    retireAll: (chatId: string) => registry.turns.retire(chatId),
    lettingGo: (chatId: string, done: Promise<void>) => registry.turns.lettingGo(chatId, done),
    chatOf: (id: string) => id,
    running: () => false,
    tracked: () => true,
  });
  const turn = (state: string, chatId = 'c') => ledger.sessionPatch({ chatId, patch: { turn: state } });
  turn('running');
  return {
    registry,
    ledger,
    call: (name: string, args: any = {}, chatId = 'c') => registry.invoke(chatId, 'thread', name, args),
    /** The turn ends, and the next message starts another at once; resolves once the ended one has let go. */
    next(chatId = 'c'): Promise<void> {
      turn('idle', chatId);
      const over = ledger.hooks.onFinished({ chatId });
      turn('running', chatId);
      return over;
    },
  };
}

const text = (res: any) => `${res.error?.code ?? ''} ${String(res.error?.message ?? res.content?.[0]?.text ?? '')}`.trim();

const image: any = {
  isEmpty: () => false,
  toBitmap: () => Buffer.from([255, 255, 255, 255]),
  resize: () => image,
  toJPEG: () => Buffer.from('jpeg'),
  getSize: () => ({ width: 1, height: 1 }),
};

/** The chat in the user's Chrome: the cursor takes `clearMs` to go at a turn's end, the page `answerMs` to say whether it asks for a sign-in. */
function inChrome({ clearMs, answerMs }: { clearMs: number; answerMs: number }) {
  const x = playExtension();
  pageChrome(x);
  // as Chrome: a command still running when the debugger detaches fails
  const running = new Set<(e: Error) => void>();
  const evaluate = x.chrome.cdp['Runtime.evaluate'];
  x.chrome.cdp['Runtime.evaluate'] = (p: any, tab: any, ext: any) => {
    if (!String(p.expression).includes('input[type=password]')) return evaluate(p, tab, ext);
    return new Promise((resolve, reject) => {
      running.add(reject);
      setTimeout(() => (running.delete(reject), resolve({ result: { value: true } })), answerMs);
    });
  };
  const handle = x.chrome.handle;
  x.chrome.handle = (method: string, params: any[], ext: any) => {
    if (method === 'chrome.debugger.detach') for (const cut of running) cut(new Error('Detached while handling command.'));
    return handle(method, params, ext);
  };
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 10_000, commandMs: 10_000 });
  relays.push(relay);
  const cursor = { clear: () => tick(clearMs), hold: () => undefined };
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image }, idleMs: 600_000, busy: () => false, cursor });
  const c = chat((chatId) => tabs.turnEnded(chatId));
  registerChromeTools(c.registry, { tabs, grants: { ...grants, browser: 'chrome' }, confirm: async () => true });
  installUserTurns({
    controller: { state: { get: () => ({}), publish: () => undefined }, send: async () => undefined },
    hostTabs: { entries: () => [] },
    chromeRelay: { tabs },
    chats: { record: () => ({ id: 'c', meta: {} }), patchMeta: () => true },
  });
  return { ...c, tabs };
}

test("CM-N12: a new turn's hand-over in the user's Chrome asks for the sign-in, however close to the last turn's end it comes", async () => {
  // the let-go cut the check of the page off, and the user read "Your turn on shop.example", with no word of a sign-in
  const orders = [
    { clearMs: 0, answerMs: 0, gap: 0 },
    { clearMs: 60, answerMs: 0, gap: 0 },
    { clearMs: 60, answerMs: 150, gap: 0 },
    { clearMs: 300, answerMs: 150, gap: 280 },
  ];
  const said = orders.map(async ({ clearMs, answerMs, gap }) => {
    const w = inChrome({ clearMs, answerMs });
    await w.call('chrome_tabs_context_mcp');
    const { tabId } = w.tabs.list('c')[0].backend;
    const opened = await w.call('chrome_navigate', { tabId, url: 'https://shop.example/login' });
    assert.equal(opened.ok, true, text(opened));
    const over = w.next();
    await tick(gap);
    const res = await w.call('chrome_request_signin', { tabId, reason: 'Sign in to continue' });
    await over;
    return /"([^"]+)"/.exec(text(res))?.[1];
  });
  assert.deepEqual(
    await Promise.all(said),
    orders.map(() => 'Sign in to shop.example'),
  );
});

test('CM-N13: a tab the new turn opens in the in-app browser while the last one lets go stays, and so does the one that turn finished on', async (t) => {
  const h = setup(t);
  const cleared = deferred();
  h.tabs.o.cursor = { clear: () => cleared.promise, hold: () => undefined };
  const c = chat((chatId) => h.tabs.turnEnded(chatId));
  for (const tool of createBrowserTools({ tabs: h.tabs, grants, confirm: async () => true })) c.registry.register(tool);
  const first = await drive(t, c.call('browser_tabs_create'));
  assert.equal(first.ok, true, text(first));
  const [before] = h.tabs.list('c');
  const over = c.next();
  const second = c.call('browser_tabs_create');
  await settle();
  cleared.resolve(null);
  const opened = await drive(t, second);
  assert.equal(opened.ok, true, text(opened));
  await drive(t, over);
  const left = h.tabs.list('c').map((tab: any) => tab.id);
  assert.equal(left.length, 2, `the chat has ${left.join(', ')} of the two tabs its turns opened`);
  assert.ok(left.includes(before.id));
  assert.deepEqual(h.log.close, []);
});

/** A tool that takes the desktop and holds a key down on it. */
const takes = (desktop: any) => ({
  name: 'desktop_probe',
  policy: 'observe',
  handler: async () => {
    await desktop.acquire('c', 'Notes');
    desktop.session('c').held.keys.add('shift');
    return 'has the desktop';
  },
});

/** This Mac's desktop over a helper that lets the keys go only once `keysUp` is resolved; `calls`: what the helper was asked. */
function onMac() {
  const calls: string[] = [];
  const keysUp = deferred();
  const helper = {
    running: true,
    acquireControl: async () => void calls.push('take'),
    releaseControl: async () => void calls.push('give back'),
    releaseInput: async () => (await keysUp.promise, void calls.push('keys up')),
  };
  const cu = new ComputerUse({ helper, grants: null, broker: null, session: () => ({}), waitMs: 0, pollMs: 1 });
  const d = new DesktopControl({ helper, cu, grants: null, broker: null });
  const c = chat((chatId) => d.turnEnded(chatId));
  c.registry.register(takes(d));
  return { ...c, cu, d, calls, keysUp };
}

test('CM-N14: the new turn keeps the desktop it takes, as the last one gave it back before', async () => {
  const c = onMac();
  await c.call('desktop_probe');
  const over = c.next();
  const second = c.call('desktop_probe');
  await settle();
  c.keysUp.resolve(null);
  assert.equal(text(await second), 'has the desktop');
  await over;
  await settle();
  assert.equal(c.cu.controlling, 'c');
  assert.deepEqual(c.calls, ['take', 'keys up', 'give back', 'take']);
});

test("CM-N19: on a Host the new turn keeps the desktop it takes too, though that desktop's let-go is not the ledger's", async () => {
  const remote = {
    lease: async () => undefined,
    command: async () => ({ ok: true }),
    release: async () => undefined,
    abort: async () => undefined,
    state: async () => ({ available: true }),
    alive: () => true,
  };
  const r = rig({
    flags: { 'shared.computerUse.parityTools': true },
    options: { hostOwner: () => 'h1', remoteDesktopFor: () => remote, hostName: () => 'box', userIdleSeconds: async () => 0 },
  });
  const call = (name: string, args: any = {}) => r.registry.invoke('c', 's1', name, args);
  // the first call builds the Host's desktop
  await call('desktop_request_access', { apps: [], reason: 'x' });
  const { desktop, cu } = r.runtime.hostDesktop.stack('h1');
  const keysUp = deferred();
  desktop.helper.releaseInput = () => keysUp.promise;
  r.registry.register(takes(desktop));
  await call('desktop_probe');
  r.registry.turns.retire('c');
  const second = call('desktop_probe');
  await settle();
  // the ended turn's key is up, and the new turn has pressed none yet: it waits
  assert.equal(desktop.session('c').held.keys.size, 0);
  keysUp.resolve(null);
  assert.equal(text(await second), 'has the desktop');
  await settle();
  assert.equal(cu.controlling, 'c');
});

test('CM-N20: a give-back slower than its time limit frees only its own hold, never the one the new turn took meanwhile', async () => {
  const c = onMac();
  await c.call('desktop_probe');
  // past the limit nobody waits for it any more
  c.registry.turns.retire('c');
  const late = c.d.turnEnded('c');
  assert.equal(text(await c.call('desktop_probe')), 'has the desktop');
  c.keysUp.resolve(null);
  await late;
  assert.equal(c.cu.controlling, 'c');
  assert.deepEqual(c.calls, ['take', 'give back', 'take', 'keys up']);
});

test('CM-N15: every tool that acts on a surface waits; one that acts on none, and another chat, do not; the operation log says how long', async () => {
  const gone = deferred();
  const c = chat((chatId) => (chatId === 'c' ? gone.promise : undefined));
  const ran: string[] = [];
  const names = ['browser_probe', 'chrome_probe', 'desktop_probe', 'computer_probe', 'sage_browser_probe', 'notes_probe'];
  for (const name of names)
    c.registry.register({ name, policy: 'observe', handler: (_: any, ctx: any) => void ran.push(`${name} ${ctx.chatId}`) });
  const over = c.next();
  const waiting = names.map((name) => c.call(name));
  await c.call('browser_probe', {}, 'other');
  await settle();
  assert.deepEqual(ran.sort(), ['browser_probe other', 'notes_probe c']);
  gone.resolve(null);
  await over;
  assert.deepEqual(
    (await Promise.all(waiting)).map((r) => r.ok),
    names.map(() => true),
  );
  assert.deepEqual(ran.filter((r) => r.endsWith(' c')).sort(), names.map((n) => `${n} c`).sort());
  const phases = c.registry.log.recent().map((e: any) => [e.tool, e.chatId, Object.keys(e.phases ?? {}).includes('letGo')]);
  assert.deepEqual(
    phases
      .filter(([, , waited]: any) => waited)
      .map(([tool]: any) => tool)
      .sort(),
    names.filter((n) => n !== 'notes_probe').sort(),
  );
  // once it is done nothing waits any more
  ran.length = 0;
  await c.call('browser_probe');
  assert.deepEqual(ran, ['browser_probe c']);
  assert.equal('letGo' in (c.registry.log.recent().at(-1).phases ?? {}), false);
});

test('CM-N16: a call stopped while it waits does nothing', async () => {
  const gone = deferred();
  const c = chat(() => gone.promise);
  let ran = 0;
  c.registry.register({ name: 'browser_probe', policy: 'observe', handler: () => void ran++ });
  const over = c.next();
  const waiting = c.call('browser_probe');
  await settle();
  c.ledger.hooks.onInterrupt('c');
  assert.equal((await waiting).error.code, 'aborted');
  gone.resolve(null);
  await over;
  await settle();
  assert.equal(ran, 0);
});

test("CM-N17: the Codex plugin's own way in waits too, but not with the word that its turn ended", async () => {
  const gone = deferred();
  const c = chat(() => gone.promise);
  const opened: string[] = [];
  const host = {
    list: () => [],
    current: () => null,
    create: async (chatId: string) => (opened.push(chatId), { id: 't1', queue: Promise.resolve(), backend: { isDestroyed: () => false } }),
  };
  const backend = (turns: any) =>
    new IabBackend({ threadId: 'cx', chatOf: () => 'c', tabs: () => host, grants: () => ({}), turns: () => turns });
  const plugin = backend(c.registry.turns);
  const over = c.next();
  const waiting = plugin.handle('getTabs', { session_id: 'cx' });
  let done = false;
  void waiting.then(() => (done = true));
  assert.equal(await plugin.handle('turnEnded', { session_id: 'cx' }), null);
  await settle();
  assert.equal(done, false);
  gone.resolve(null);
  await over;
  assert.deepEqual(await waiting, []);
  // stopped while it waits: nothing reaches the browser
  const again = deferred();
  c.registry.turns.lettingGo('c', again.promise);
  const stopped = plugin.handle('createTab', { session_id: 'cx' });
  plugin.stopped();
  again.resolve(null);
  await assert.rejects(stopped, { code: 'stopped', message: 'Stopped by the user before it ran' });
  assert.deepEqual(opened, []);
  // with no registry yet there is no turn to wait for
  assert.deepEqual(await backend(null).handle('getTabs', { session_id: 'cx' }), []);
});

test('CM-N18: the ledger hands over each let-go as it starts, and a call waits for all that run', async () => {
  const turns = new TurnTokens();
  const [one, two] = [deferred(), deferred()];
  const ran: string[] = [];
  assert.equal(
    turns.afterLetGo('c', () => 'at once'),
    'at once',
  );
  turns.lettingGo('c', one.promise);
  turns.lettingGo('c', two.promise);
  const waiting = turns.afterLetGo('c', () => ran.push('ran'));
  two.resolve(null);
  await settle();
  assert.deepEqual(ran, []);
  one.resolve(null);
  await waiting;
  assert.deepEqual(ran, ['ran']);
  assert.equal(
    turns.afterLetGo('c', () => 'at once'),
    'at once',
  );
  // a ledger no one listens to works as before
  const plain = turnLedger({
    steps: [],
    abortChat: () => undefined,
    chatOf: (id: string) => id,
    running: () => false,
    tracked: () => true,
  });
  await plain.end('c');
});
