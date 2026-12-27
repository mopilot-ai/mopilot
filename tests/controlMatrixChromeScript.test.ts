// CM-Z40 / CM-Z41 / CM-Z42: chrome_browser_script runs the in-app browser's script runtime on the user's Chrome, with Chrome's tab ids, the same gates, and one sentence for sharing a tab.
// The registry, tools, relay and Chrome host are real; the extension and Chrome are fakes on loopback (tests/support/chrome-relay-kit.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension } from './support/chrome-relay-kit.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools, TOOLS } = require('../electron/capabilities/browser/chromeTools.cjs');
const { SHARE_TAB, createChromeIds } = require('../electron/capabilities/browser/chromeIds.cjs');
const { edgeIds, IDENTITY_IDS } = require('../electron/capabilities/browser/scriptIds.cjs');
const { REFERENCE, DESCRIPTION, CHROME_REFERENCE, CHROME_DESCRIPTION } = require('../electron/capabilities/browser/scriptDoc.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { groupOf } = require('../electron/capabilities/mcp/toolTiers.cjs');
const { surfaceNote } = require('../electron/capabilities/contract/surfaceNote.cjs');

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
const text = (out: any[]) => out.map((c) => c.text).join('\n');

const PAGE = ['- heading "Shop" [ref_1]', '- button "Add" [ref_2]'];

/** @param reads the fake page answers the page-tree reads (a page diff follows a script's navigation) */
function world(reads = false) {
  const x = playExtension();
  pageChrome(x);
  if (reads)
    x.chrome.cdp['Runtime.evaluate'] = (p: any) =>
      String(p.expression).includes('navigator.userAgent')
        ? { result: { value: 'Chrome/140' } }
        : { result: { value: { value: { quietMs: 1000, visibility: 'visible', lines: PAGE, truncated: false }, seq: 0 } } };
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image } });
  const asked: string[] = [];
  const grants = {
    // a chat that asks: Full access never shows the card
    anchor: () => 'ask',
    peek: () => 'ok',
    require: async () => undefined,
    riskOf: () => ({ level: 'normal' }),
    act: async () => undefined,
  };
  const confirm = async (ctx: any, req: any) => {
    asked.push(`${ctx.chatId} ${req.tool} ${req.origin}`);
    return true;
  };
  const registry = new Registry();
  const off = registerChromeTools(registry, { tabs, grants, confirm });
  const invoke = async (name: string, args: any = {}, chatId = 'c', signal: AbortSignal | null = null) => {
    const res = await registry.invoke(chatId, 'thread', name, args, { signal });
    if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code });
    return res.content as any[];
  };
  /** A tab of the chat's group on a site; its Chrome id. */
  const open = async (url = 'https://a.example/', chatId = 'c') => {
    await invoke('chrome_tabs_context_mcp', {}, chatId);
    const { tabId } = tabs.list(chatId)[0].backend;
    await invoke('chrome_navigate', { tabId, url }, chatId);
    return tabId as number;
  };
  const script = (code: string, chatId = 'c', signal: AbortSignal | null = null) =>
    invoke('chrome_browser_script', { code }, chatId, signal);
  /** Waits until the chat's tab shows `url`: the script that opens it has begun. */
  const shows = (url: string, chatId = 'c') => waitFor(() => tabs.list(chatId)[0].url === url, `${chatId}'s tab to show ${url}`);
  /** How often Chrome was told to open `url`. */
  const opened = (url: string) =>
    x.chrome.log.filter(([m, p]) => m === 'chrome.debugger.sendCommand' && p[1] === 'Page.navigate' && p[2].url === url).length;
  return { tabs, registry, invoke, open, script, shows, opened, asked, off };
}

/** The value a script call returned, as the model reads it. */
const resultOf = (out: any[]) => {
  const v = JSON.parse(/Result: ([^\n]*)/.exec(text(out))![1]);
  // a script returns JSON text for anything but a plain value
  return typeof v === 'string' && /^[[{]/.test(v) ? JSON.parse(v) : v;
};

test('CM-Z40: chrome_browser_script is a deferred Chrome tool with Chrome’s own short text', () => {
  const t = TOOLS.browser_script;
  assert.equal(t.via, 'browser_script');
  assert.equal(t.description, CHROME_DESCRIPTION);
  assert.ok(CHROME_DESCRIPTION.length <= 1250, `${CHROME_DESCRIPTION.length} characters`);
  assert.match(CHROME_DESCRIPTION, /the user's Chrome/);
  assert.doesNotMatch(
    CHROME_DESCRIPTION + CHROME_REFERENCE,
    /built-in browser|temporary|close when your turn ends|browser_navigate|browser_script/,
  );
  assert.match(CHROME_REFERENCE, /Tab ids are Chrome's own numbers/);
  assert.match(CHROME_REFERENCE, /For a single step, navigate, computer and read_page are simpler/);
  // the in-app browser's text is the same pieces, unchanged
  assert.match(DESCRIPTION, /the MoPilot built-in browser/);
  assert.match(REFERENCE, /unmarked tabs close when your turn ends/);
  assert.match(DESCRIPTION, /await tab\.markDeliverable\(\)/);
  // the reference of the full API is one text for every host: the same rows after the opening ones
  assert.equal(CHROME_REFERENCE.split('\n').slice(2, -1).join('\n'), REFERENCE.split('\n').slice(2, -1).join('\n'));
  const w = world();
  const schema = w.registry.list({ all: true }).find((x: any) => x.name === 'chrome_browser_script').inputSchema;
  w.off();
  assert.deepEqual(schema.required, ['code']);
  assert.equal(schema.properties.tabId, undefined, 'a script picks its tabs itself');
});

test('CM-Z40: a script in Chrome sees Chrome’s tab ids and names Chrome in agent.browsers.list()', async () => {
  const w = world(true);
  const id = await w.open();
  const out = await w.script(
    `const t = await tabs.list();
     const g = await tabs.get(tab.id);
     const s = await tabs.selected();
     const b = await agent.browsers.list();
     return JSON.stringify({ cur: tab.id, list: t.map((x) => x.id), got: g.id, sel: s.id, b });`,
  );
  const r = resultOf(out);
  assert.equal(r.cur, id);
  assert.deepEqual(r.list, [id]);
  assert.equal(r.got, id);
  assert.equal(r.sel, id);
  assert.deepEqual(r.b, [{ id: 'chrome', name: "The user's Chrome" }]);
  assert.doesNotMatch(text(out), /tab_[0-9a-f]{6}/, 'no host id reaches the model');
  // the tab the script acts on is Chrome's tab: navigating by its id works, and the page diff follows
  const nav = await w.script(`await tab.goto('https://b.example/'); return JSON.stringify([await tab.url(), tab.id]);`);
  assert.deepEqual(resultOf(nav), ['https://b.example/', id]);
  assert.match(text(nav), /<page_(diff|tree)>/);
  w.off();
});

test('CM-Z40: variables stay for the next script call of the turn and end with it', async () => {
  const w = world();
  await w.open();
  await w.script('let n = 41;');
  assert.equal(resultOf(await w.script('n = n + 1; return n;')), 42);
  await w.tabs.turnEnded('c');
  assert.equal(resultOf(await w.script('return typeof n;')), 'undefined');
  w.off();
});

test('CM-Z40: two chats script at once with their own variables, and the end of one chat’s turn leaves the other’s script alone', async () => {
  const w = world();
  await w.open('https://a.example/', 'c');
  const theirs = await w.open('https://b.example/', 'd');
  const ending = w.script(`let who = 'c'; await tab.goto('https://c.example/'); for (;;) await sleep(20);`, 'c');
  // d's script goes on until its chat has a second tab, which it gets after c's turn has ended
  const other = w.script(
    `let who = 'd'; await tab.goto('https://d.example/');
     while ((await tabs.list()).length < 2) await sleep(20);
     return JSON.stringify([who, tab.id]);`,
    'd',
  );
  await Promise.all([w.shows('https://c.example/', 'c'), w.shows('https://d.example/', 'd')]);
  const ended = assert.rejects(ending, (e: any) => e.code === 'aborted' && /The turn ended/.test(e.message));
  await w.tabs.turnEnded('c');
  await ended;
  await w.invoke('chrome_tabs_create_mcp', {}, 'd');
  assert.deepEqual(resultOf(await other), ['d', theirs]);
  assert.equal(resultOf(await w.script('return who;', 'd')), 'd');
  assert.equal(resultOf(await w.script('return typeof who;', 'c')), 'undefined');
  w.off();
});

test('CM-Z40: the script’s id adapter maps both ways and is the identity for the in-app browser', async () => {
  const calls: any[] = [];
  const dispatch = async (op: string, args: any) => {
    calls.push([op, args]);
    if (op === 'tabs.list') return [{ id: 'h1', title: 't' }];
    if (op === 'tabs.selected') return null;
    return { id: 'h1' };
  };
  const unnamed = createChromeIds({ list: () => [{ id: 't9', backend: {} }] });
  assert.equal(unnamed.scriptIds.out('c', 't9'), 't9', 'a tab Chrome has not named yet goes by the host’s own id');
  const ids = { in: (_c: string, id: any) => `host${id}`, out: (_c: string, id: any) => Number(String(id).slice(1)) };
  const edge = edgeIds(dispatch, ids, 'c');
  assert.deepEqual(await edge('tab.title', { tab: 7 }), { id: 1 });
  assert.deepEqual(await edge('tabs.get', { id: '8' }), { id: 1 });
  assert.deepEqual(await edge('tabs.list', {}), [{ id: 1, title: 't' }]);
  assert.equal(await edge('tabs.selected', {}), null);
  assert.deepEqual(await edge('tab.resolve', { tab: null }), { id: 1 });
  assert.deepEqual(
    calls.map(([op, a]) => [op, a.tab ?? a.id]),
    [
      ['tab.title', 'host7'],
      ['tabs.get', 'host8'],
      ['tabs.list', undefined],
      ['tabs.selected', undefined],
      ['tab.resolve', undefined],
    ],
  );
  assert.equal(edgeIds(dispatch, IDENTITY_IDS, 'c'), dispatch, 'the in-app browser keeps its own ids');
  assert.equal(IDENTITY_IDS.out('c', 'tab_a'), 'tab_a');
  assert.equal(IDENTITY_IDS.in('c', 'tab_a'), 'tab_a');
});

test('CM-Z41: a script in Chrome asks once per site per turn for page JavaScript, as chrome_javascript_tool does', async () => {
  const w = world();
  await w.open('https://a.example/');
  await w.script('return await tab.evaluate(() => 1);');
  await w.script('return await tab.evaluate(() => 2);');
  await w.invoke('chrome_javascript_tool', { text: '3', tabId: w.tabs.list('c')[0].backend.tabId });
  assert.deepEqual(w.asked, ['c JavaScript https://a.example'], 'one card for the site in the turn, shared with the other tool');
  await w.tabs.turnEnded('c');
  await w.script('return await tab.evaluate(() => 4);');
  assert.equal(w.asked.length, 2, 'the next turn asks again');
  w.off();
});

test('CM-Z41: a tab the user took over refuses the script, naming it as Chrome does', async () => {
  const w = world();
  const id = await w.open();
  assert.equal(w.tabs.takeOver('c', w.tabs.list('c')[0].id), true);
  await assert.rejects(w.script(`await tab.goto('https://b.example/');`), (e: any) => {
    assert.match(e.message, new RegExp(`The user took over ${id} and is using it now`));
    assert.doesNotMatch(e.message, /tab_[0-9a-f]{6}/);
    return true;
  });
  w.off();
});

test('CM-Z41: Stop, a take-over and a closed tab each end a script at work: none of its later steps runs', async () => {
  const w = world();
  const id = await w.open();
  /** A script that opens `url` over and over until something ends it. */
  const loop = (url: string, signal: AbortSignal | null = null) => w.script(`for (;;) await tab.goto('${url}');`, 'c', signal);
  /** The script that opened `old` opens nothing more while the one at work opens `url` again and again. */
  const over = async (old: string, url: string) => {
    // a tab's steps run one after another: once the new script's first is sent, the old one's last is over
    await waitFor(() => w.opened(url) >= 1, `a script to open ${url}`);
    const was = w.opened(old);
    await waitFor(() => w.opened(url) >= 4, `the script to open ${url} again`);
    assert.equal(w.opened(old), was, `the script that opened ${old} is over`);
  };
  const stop = new AbortController();
  const stopped = loop('https://b.example/', stop.signal);
  await w.shows('https://b.example/');
  stop.abort();
  await assert.rejects(stopped, /cancelled this call before it finished/);
  // the next script starts afresh on the same tab
  const taken = loop('https://c.example/');
  await over('https://b.example/', 'https://c.example/');
  const [tab] = w.tabs.list('c');
  assert.equal(w.tabs.takeOver('c', tab.id), true);
  await assert.rejects(taken, new RegExp(`The user took over ${id} and is using it now`));
  assert.equal(w.tabs.takeOver('c', tab.id, false), true, 'handed back');
  const orphan = loop('https://d.example/');
  await over('https://c.example/', 'https://d.example/');
  await w.invoke('chrome_tabs_close_mcp', { tabId: id });
  // closed in the middle of a step or a page load, or between two steps
  await assert.rejects(orphan, new RegExp(`Tab ${id} (?:was closed|closed while loading)|No tab ${id} in this chat's tab group`));
  // nor does it go on in the chat's next tab
  await w.open();
  const end = new AbortController();
  const last = loop('https://e.example/', end.signal);
  await over('https://d.example/', 'https://e.example/');
  end.abort();
  await assert.rejects(last, /cancelled this call before it finished/);
  w.off();
});

test('CM-Z41: a tab outside the chat’s group is refused with the other tools’ text, and another chat’s tabs stay out of reach', async () => {
  const w = world();
  const mine = await w.open('https://a.example/', 'c');
  const theirs = await w.open('https://b.example/', 'other');
  assert.notEqual(mine, theirs);
  const refusal = (e: any) => /No tab \d+ in this chat's tab group\. Call tabs_context_mcp to list them\./.exec(e.message)![0];
  const viaTool = await w
    .invoke('chrome_navigate', { tabId: theirs, url: 'https://x.example/' }, 'c')
    .then(() => assert.fail('the tool took a foreign tab'), refusal);
  const viaScript = await w
    .script(`await (await tabs.get(${theirs})).goto('https://x.example/');`)
    .then(() => assert.fail('the script took a foreign tab'), refusal);
  assert.equal(viaScript.replace(String(theirs), 'N'), viaTool.replace(String(theirs), 'N'));
  // nor does a host id of the other chat's tab work
  const hostId = w.tabs.list('other')[0].id;
  await assert.rejects(w.script(`await tabs.get(${JSON.stringify(hostId)});`), /No tab tab_/);
  assert.equal(w.tabs.list('other')[0].backend.tabId, theirs);
  w.off();
});

test('CM-Z41: the script waits in the deferred page group of Chrome, never in its core', () => {
  assert.deepEqual(groupOf('chrome_browser_script'), groupOf('chrome_browser_batch'));
  assert.equal(groupOf('chrome_browser_script')?.group, 'chrome_page');
  assert.notEqual(groupOf('chrome_browser_script')?.group, 'chrome');
});

test('CM-Z41: the model is told to use one script call for many steps in Chrome only when it is shown the tool', () => {
  const base = ['chrome_tabs_context_mcp', 'chrome_navigate'];
  assert.match(
    surfaceNote([...base, 'chrome_browser_script'], { yourChrome: false }),
    /the chrome_\* tools \(start with chrome_tabs_context_mcp, then chrome_navigate\); for many steps, prefer one chrome_browser_script call\. /,
  );
  assert.doesNotMatch(surfaceNote(base, { yourChrome: false }), /prefer one/);
  // the in-app browser's line is its own
  assert.doesNotMatch(surfaceNote(['browser_navigate', ...base], { yourChrome: false }), /prefer one/);
});

test('CM-Z42: every refusal of a tab the chat does not have says how to share one, in the same sentence', async () => {
  assert.equal(
    SHARE_TAB,
    "To share a page, open MoPilot's side panel on it and send a message there, or drag its tab into this chat's tab group.",
  );
  const w = world();
  const none = text(await w.invoke('chrome_tabs_context_mcp', { createIfEmpty: false }));
  assert.match(none, /This chat has no tab group in Chrome yet\./);
  assert.ok(none.endsWith(SHARE_TAB));
  await w.open();
  await assert.rejects(w.invoke('chrome_read_page', { tabId: 424242 }), (e: any) => {
    assert.ok(e.message.startsWith("No tab 424242 in this chat's tab group. Call tabs_context_mcp to list them."));
    assert.ok(e.message.endsWith(SHARE_TAB));
    return true;
  });
  w.off();
});
