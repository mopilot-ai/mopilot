// CM-Z37: a yes to page JavaScript in the user's Chrome lasts the turn it was given in, as it does in the in-app browser
// (#816). The registry, tools, relay and Chrome host are real, and the turn ends as main ends it (tabs.turnEnded); only
// the extension and Chrome are fakes on loopback (tests/support/chrome-relay-kit.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension, until } from './support/chrome-relay-kit.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools } = require('../electron/capabilities/browser/chromeTools.cjs');
const { createBrowserTools } = require('../electron/capabilities/browser/hostTools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { ScriptApprovals } = require('../electron/capabilities/browser/scriptApprovals.cjs');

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

function world() {
  const x = playExtension();
  pageChrome(x);
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image } });
  const grants = {
    // a chat that asks: Full access never shows the card
    anchor: () => 'ask',
    peek: () => 'ok',
    require: async () => undefined,
    riskOf: () => ({ level: 'normal' }),
    act: async () => undefined,
  };
  const asked: string[] = [];
  // the user's answer: a value, or a promise for a card they have not answered yet
  const st: { answer: boolean | Promise<boolean> } = { answer: true };
  const confirm = async (ctx: any, req: any) => {
    asked.push(`${ctx.chatId} ${req.tool} ${req.origin}`);
    return st.answer;
  };
  return { tabs, grants, asked, st, confirm };
}

/** The tools as main registers them; `call` throws what the model would be told. */
function registered(w: ReturnType<typeof world>) {
  const registry = new Registry();
  const off = registerChromeTools(registry, { tabs: w.tabs, grants: w.grants, confirm: w.confirm });
  const call = async (chatId: string, name: string, args: any = {}) => {
    const res = await registry.invoke(chatId, 'thread', name, args);
    if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code });
    return res;
  };
  /** Opens a site in a tab of the chat's group; returns the page JavaScript call for that tab (Chrome's own tab id). */
  const open = async (chatId: string, url: string) => {
    await call(chatId, 'chrome_tabs_context_mcp');
    const { tabId } = w.tabs.list(chatId)[0].backend;
    await call(chatId, 'chrome_navigate', { tabId, url });
    return () => call(chatId, 'chrome_javascript_tool', { tabId, text: 'document.title' });
  };
  return { registry, open, off };
}

test('CM-Z37: a yes to JavaScript in the user’s Chrome is for its turn: the next turn of the same thread asks again', async () => {
  const w = world();
  const run = await registered(w).open('c', 'https://a.example/');
  await run();
  await run();
  assert.deepEqual(w.asked, ['c JavaScript https://a.example'], 'one card per site per turn');

  await w.tabs.turnEnded('c');
  await run();
  assert.equal(w.asked.length, 2, 'the next turn asks again');
  await run();
  assert.equal(w.asked.length, 2, 'and its yes covers the rest of that turn');
});

test('CM-Z37: another chat’s turn ending leaves this chat’s yes alone, and a no is never remembered as a yes', async () => {
  const w = world();
  const run = await registered(w).open('c', 'https://a.example/');
  w.st.answer = false;
  await assert.rejects(run(), (e: any) => e.code === 'denied');
  w.st.answer = true;
  await run();
  assert.equal(w.asked.length, 2);

  await w.tabs.turnEnded('other');
  await run();
  assert.equal(w.asked.length, 2);
});

test('CM-Z37: a yes given to a card that outlived its turn does not cover the next turn', async () => {
  const w = world();
  const run = await registered(w).open('c', 'https://a.example/');
  let answer: (yes: boolean) => void = () => undefined;
  w.st.answer = new Promise((resolve) => (answer = resolve));
  const late = run().catch(() => undefined);
  await until(() => w.asked.length === 1);
  await w.tabs.turnEnded('c');
  answer(true);
  await late;
  w.st.answer = true;
  await run();
  assert.equal(w.asked.length, 2);
});

test('CM-Z37: the yes is gone the moment its turn is over, though the browser has not let go of its tabs yet', async () => {
  const w = world();
  const { registry, open } = registered(w);
  const run = await open('c', 'https://a.example/');
  await run();
  await run();
  assert.equal(w.asked.length, 1);
  // what main does first when a turn ends (turnEnd.cjs); a slow page, or a next turn that began meanwhile, keeps
  // tabs.turnEnded from having run by the next turn's first call
  registry.turns.retireTurn('c', null);
  await run();
  assert.equal(w.asked.length, 2);
  await run();
  assert.equal(w.asked.length, 2);
});

test('CM-Z37: the sites allowed are the current turn’s and thread’s, and the store stops with its tools', async () => {
  const w = world();
  const { off } = registered(w);
  const listening = w.tabs.turnEndListeners.size;
  off();
  assert.ok(w.tabs.turnEndListeners.size < listening, 'unregistered tools stop listening for turn ends');

  const store = new ScriptApprovals(w.tabs);
  const first = store.sites({ chatId: 'c', segmentId: 'claude' });
  first.add('https://a.example');
  assert.ok(store.sites({ chatId: 'c', segmentId: 'claude' }).has('https://a.example'));
  assert.equal(store.sites({ chatId: 'c', segmentId: 'codex' }).size, 0, 'a harness switch within the turn starts empty');
  assert.equal(store.sites({ chatId: 'd', segmentId: 'claude' }).size, 0);
  store.sites({ chatId: 'c', segmentId: 'codex' }).add('https://b.example');
  await w.tabs.turnEnded('c');
  assert.equal(store.sites({ chatId: 'c', segmentId: 'codex' }).size, 0);
  store.stop();
});

test('CM-Z37: tools created with nobody to end the turn remember no yes: every run asks', async () => {
  const w = world();
  const tools = new Map<string, any>(
    createBrowserTools({ tabs: w.tabs, grants: { ...w.grants, browser: 'chrome' }, confirm: w.confirm }).map((t: any) => [t.name, t]),
  );
  const ctx = { chatId: 'c', segmentId: 'thread' };
  await tools.get('browser_navigate').handler({ url: 'https://a.example/' }, ctx);
  await tools.get('browser_javascript_exec').handler({ text: '1' }, ctx);
  await tools.get('browser_javascript_exec').handler({ text: '2' }, ctx);
  assert.equal(w.asked.length, 2);
});
