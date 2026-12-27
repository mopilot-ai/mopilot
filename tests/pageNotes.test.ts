// pageNotes.cjs: which chats are shown the hand-off tool, and the lines after a call (what broke, the sign-in line) from the calls' own context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPageNotes, shownIn } = require('../electron/capabilities/browser/pageNotes.cjs');
const { acted, called, doing, inOtherHands } = require('../electron/capabilities/browser/pageProblems.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { recentIgnored } = require('../electron/ignored.cjs');

test('shownIn: true while the registry lists the tool for the chat, false once it is hidden', () => {
  const registry = new Registry();
  registry.register({ name: 'browser_request_signin', policy: 'observe', handler: async () => [] });
  const shown = shownIn(registry, 'browser_request_signin');
  assert.equal(shown('c'), true);
  registry.setHidden((name: string) => name === 'browser_request_signin');
  assert.equal(shown('c'), false);
  assert.equal(shownIn(registry, 'browser_nothing')('c'), false);
});

/** The notes of a chat with these tabs, the first of them current. */
const notes = (signinTool = () => true, open: any[] = [], readable: (tab: any) => boolean = () => true) =>
  createPageNotes({ tabs: { list: () => open, current: () => open[0] ?? null }, readable, signinTool });
const fresh = (url = 'https://a.example/login#top', o: any = {}) => ({
  id: 'tab_1',
  chatId: 'c',
  url,
  signin: null,
  openedAt: 0,
  console: [] as any[],
  network: new Map(),
  netOrder: [],
  ...o,
});
/** The tab's page throws `text` now. */
const throws = (tab: any, text: string) => tab.console.push({ at: Date.now(), uncaught: true, page: tab.url, by: doing(tab), text });
const said = (out: any[]) => out.map((c) => c.text).join('\n');

test('read and after: the sign-in line comes once per page address (a fragment is the same page) and is spent by the call that carried it', () => {
  const n = notes();
  const tab = fresh();
  const ctx: any = { chatId: 'c', began: 0 };
  n.read(tab, ctx, true);
  assert.match(
    n.after(ctx)[0].text,
    /^This page asks for a sign-in\. Never type a password: hand the tab to the user with browser_request_signin\.$/,
  );
  assert.deepEqual(n.after(ctx), [], 'the call said it once');
  tab.url = 'https://a.example/login#other';
  n.read(tab, ctx, true);
  assert.deepEqual(n.after(ctx), [], 'the same page');
  tab.url = 'https://a.example/other';
  n.read(tab, ctx, true);
  assert.equal(n.after(ctx).length, 1, 'another page');
});

test('read: no line without a credential field or when the chat is not shown the tool', () => {
  const ctx: any = { chatId: 'c', began: 0 };
  const quiet = (n: any, tab: any, credential: boolean | undefined) => {
    n.read(tab, ctx, credential);
    return n.after(ctx);
  };
  assert.deepEqual(quiet(notes(), fresh(), false), []);
  assert.deepEqual(quiet(notes(), fresh(), undefined), []);
  assert.deepEqual(
    quiet(
      notes(() => false),
      fresh(),
      true,
    ),
    [],
  );
});

test('after: what broke and the sign-in line share one text block, in that order', () => {
  const tab: any = fresh('https://a.example/x');
  const n = notes(undefined, [tab]);
  const ctx: any = { chatId: 'c', began: Date.now(), touched: tab };
  acted(tab);
  throws(tab, 'boom');
  n.read(tab, ctx, true);
  const [block, ...rest] = n.after(ctx);
  assert.deepEqual(rest, []);
  assert.equal(block.text.split('\n').length, 2);
  assert.match(block.text, /^Page errors \(1\): boom\.\nThis page asks/);
});

test('after: what broke in any tab of the chat is told, another tab’s by its id; a step of a batch leaves it to the batch, and a call that ends first to the one still under way', () => {
  const [one, two, last, closed] = ['1', '2', '3', '4'].map((k) => fresh('https://a.example/x', { id: `tab_${k}` }));
  const n = notes(undefined, [one, two, last]);
  const began = Date.now();
  // a batch clicked in every tab; the last one closed with the click
  const batch = called('c');
  for (const tab of [one, two, last, closed]) {
    acted(tab);
    throws(tab, `boom ${tab.id}`);
  }
  assert.deepEqual(n.after({ chatId: 'c', began, touched: one }, true), [], 'a step says nothing');
  // another call acted in the closed tab too, and is answered before the batch
  const other = called('c');
  acted(closed);
  assert.equal(
    said(n.after({ chatId: 'c', began, touched: closed })),
    'Page errors (1): boom tab_4.',
    'the other tabs are the batch’s to tell of',
  );
  other();
  assert.equal(
    said(n.after({ chatId: 'c', began, touched: last })),
    'Page errors (1): boom tab_3.\nIn tab_1: Page errors (1): boom tab_1.\nIn tab_2: Page errors (1): boom tab_2.',
  );
  batch();
  // a call that only reads tells what came late, too
  throws(one, 'late');
  throws(two, 'later');
  assert.equal(
    said(n.after({ chatId: 'c', began: Date.now() + 1, touched: null })),
    'Page errors (1): late (from before this call).\nIn tab_2: Page errors (1): later (from before this call).',
  );
});

test('call: a tool’s call is under way until it is answered, also one that fails', async () => {
  const tab: any = fresh();
  const n = notes(undefined, [tab]);
  const answer = n.call(async (args: any, ctx: any) => (acted(tab), [args.text, ctx.chatId, inOtherHands(tab)]));
  assert.deepEqual(await answer({ text: 'x' }, { chatId: 'c' }), ['x', 'c', false]);
  const failing = n.call(async () => {
    acted(tab);
    throw new Error('covered');
  });
  await assert.rejects(failing({}, { chatId: 'c' }), /covered/);
  // neither is counted any more: a call alone in the tab finds it in no other hands
  assert.deepEqual((await answer({ text: 'y' }, { chatId: 'c' }))[2], false);
});

test('failed: a call that failed after it acted leaves what broke to the next answer', () => {
  const tab: any = fresh('https://a.example/x');
  const n = notes(undefined, [tab]);
  const ctx: any = { chatId: 'c', began: Date.now(), touched: null };
  acted(tab);
  throws(tab, 'boom');
  n.failed(ctx);
  assert.equal(said(n.after({ chatId: 'c', began: Date.now() + 1, touched: null })), 'Page errors (1): boom (from before this call).');
});

test('after: what broke on a page is told while the chat may read that page, or on the user’s yes in this call', (t) => {
  const tab: any = fresh('https://a.example/x');
  const asked: string[] = [];
  let may = false;
  const n = notes(undefined, [tab], (t: any) => (asked.push(t.url), may));
  const ctx = (o: any = {}) => ({ chatId: 'c', began: Date.now(), touched: tab, ...o });
  t.after(called('c'));
  acted(tab);
  throws(tab, 'one');
  throws(tab, 'two');
  assert.deepEqual(n.after(ctx({ began: 0 })), []);
  assert.deepEqual(asked, ['https://a.example/x'], 'asked once a page and call');
  assert.deepEqual(n.after(ctx({ siteAllowed: new Set(['https://b.example']) })), []);
  assert.match(said(n.after(ctx({ siteAllowed: new Set(['https://a.example']) }))), /^Page errors \(2\): one.*; two/);
  throws(tab, 'three');
  may = true;
  assert.match(said(n.after(ctx())), /^Page errors \(1\): three/);
});

test('an error in the look at the tabs changes no call: one that did its work answers, one that failed fails for its own reason', () => {
  const broken: any = fresh('https://a.example/x', { console: null });
  const n = notes(undefined, [broken]);
  const ctx: any = { chatId: 'c', began: Date.now(), touched: broken, signinNote: true };
  n.failed(ctx);
  assert.match(said(n.after(ctx)), /^This page asks for a sign-in/);
  assert.match(recentIgnored().at(-1).context, /tell what broke in a tab/);
});

test('view: a page the model may not read, a failed read and the switch off give no view; a read that meets a credential field arms the line', async () => {
  const lines = ['- button "Go" [ref_1]'];
  let credential = true;
  const tabs = {
    list: () => [],
    current: () => null,
    run: async (_t: any, f: any) => f(),
    ready: async () => {},
    readPage: async () => ({ lines, truncated: false, credential }),
  };
  const snapshots = { options: () => ({ filter: 'visible', depth: 15, maxChars: 100 }), update: () => '<page_tree>x</page_tree>' };
  let readable = true;
  let on = true;
  const n = createPageNotes({ tabs, snapshots, pageDiff: () => on, readable: () => readable, signinTool: () => true });
  const ctx: any = { chatId: 'c', began: 0 };
  const tab = fresh();
  assert.equal(await n.view(tab, ctx), '<page_tree>x</page_tree>');
  assert.equal(n.after(ctx).length, 1);
  readable = false;
  assert.equal(await n.view(tab, ctx), null);
  readable = true;
  tabs.readPage = async () => {
    throw new Error('gone');
  };
  assert.equal(await n.view(tab, ctx), null);
  on = false;
  assert.equal(await n.view(tab, ctx), null);
  assert.equal(await createPageNotes({ tabs, readable: () => true }).view(tab, ctx), null);
  credential = false;
});
