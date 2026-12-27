// The rules that go by a tool's name hold for what a call runs inside itself (electron/capabilities/contract/stepRules.cjs): a batch's
// steps and a script's page JavaScript, for a paired device's allowlist (#1364) and MoMo's private reads (#2283). Through the real
// registry, the real tools of both browsers, a real paired connection and MoMo's real gate, over fake tabs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { world } from './support/computer-access-kit.ts';
import { makeTabs } from './support/browser-host-tools/fixture.ts';
import { pageChrome, playExtension } from './support/chrome-relay-kit.ts';
import { auditLog } from './support/momo-trust.ts';

const require = createRequire(import.meta.url);
const { Registry, ToolError } = require('../electron/capabilities/contract/registry.cjs');
const { runStep } = require('../electron/capabilities/contract/stepRules.cjs');
const { registerBrowserTools, BROWSER_TOOL_NAMES } = require('../electron/capabilities/browser/hostTools.cjs');
const { registerChromeTools, CHROME_TOOL_NAMES } = require('../electron/capabilities/browser/chromeTools.cjs');
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { OriginGrants } = require('../electron/capabilities/browser/origins.cjs');
const { NEVER } = require('../electron/computerAccess/allowlist.cjs');
const { IDLE_MS } = require('../electron/computerAccess/store.cjs');
const { Sentinel } = require('../electron/momo/sentinel.cjs');
const { createTrustGate } = require('../electron/momo/trustGate.cjs');
const { createMomoCallGate, CLASSES, SCRIPTS } = require('../electron/momo/toolTrust.cjs');

const relays: any[] = [];
/** Take the tools out of their registry again, which ends their script workers. */
const offs: (() => void)[] = [];
after(() => {
  for (const off of offs) off();
  for (const r of relays) r.stop();
});

const VISIT = { url: 'https://bank.example/accounts', title: 'My accounts', lastVisit: 0, visitCount: 3 };

/**
 * The in-app browser's tools and the user's Chrome's in one registry, as main has them; the user says yes to every card.
 * `level`: what the pages' sites are allowed for already, so nothing asks for that.
 */
function browsers({ level = 'write' }: { level?: 'read' | 'write' } = {}) {
  const registry = new Registry();
  /** every card that asked about a site */
  const asked: any[] = [];
  const askGrants = () => {
    const grants = new OriginGrants({
      file: null,
      anchor: () => 'ask',
      ask: async (...a: any[]) => (asked.push(a), { decision: 'allow', scope: 'once', level: 'write' }),
    });
    for (const site of ['https://a.example', 'https://example.com']) grants.set(site, level);
    return grants;
  };
  const tabs = makeTabs();
  tabs.onTurnEnd = () => () => undefined;
  /** every search of this Mac's history */
  const searches: any[] = [];
  const search = (q: any) => (searches.push(q), [VISIT]);
  const memory = { history: () => ({ search }), bookmarks: () => ({ search: () => [] }) };
  offs.push(registerBrowserTools(registry, { tabs, grants: askGrants(), memory, confirm: async () => true }));
  const x = playExtension();
  pageChrome(x);
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const chrome = chromeBrowserTabs({ relay, images: { fromBuffer: () => null } });
  offs.push(registerChromeTools(registry, { tabs: chrome, grants: askGrants(), confirm: async () => true }));
  /** page scripts the model's own code ran, in the in-app browser */
  const pageScripts = () => tabs.called('exec').length;
  return { registry, tabs, chrome, searches, pageScripts, asked };
}
const textOf = (r: any) => [...r.content.map((c: any) => c.text ?? ''), r.error?.message ?? ''].join('\n');
const step = (name: string, input: any = {}) => ({ name, input });
/** The fewest arguments a tool's own schema takes, so a refusal is the rule's and not a bad argument's. */
function argsFor(registry: any, name: string) {
  const { properties = {}, required = [] } = registry.tools.get(name).schema;
  const value = (p: any) => p.enum?.[0] ?? ({ string: 'x', integer: 1, number: 1, boolean: true, array: [] } as any)[p.type] ?? {};
  return Object.fromEntries(required.map((k: string) => [k, value(properties[k])]));
}
const NOT_HERE = /is not something this device may use on this Mac/;

test('a paired device: every tool it may never call is refused as a step of a batch too, by its own name, before it does anything', async () => {
  const { registry, tabs, searches, pageScripts } = browsers();
  const w = await world({ registry });
  try {
    const { c } = await w.pair({ browser: true, chrome: true });
    const call = (tool: string, args: any) => c.call({ chat: 'chat-1', turn: 't1', tool, args });
    const kept = [...NEVER].filter((n: string) => BROWSER_TOOL_NAMES.includes(n) || CHROME_TOOL_NAMES.includes(n));
    assert.ok(kept.includes('browser_history_search') && kept.includes('chrome_javascript_tool'), kept.join());
    for (const name of kept) {
      const args = argsFor(registry, name);
      const alone = await call(name, args);
      assert.deepEqual([alone.ok, alone.error.code], [false, 'not_allowed'], name);
      const chrome = name.startsWith('chrome_');
      const before = w.log.recent().length;
      const r = await call(chrome ? 'chrome_browser_batch' : 'browser_batch', {
        actions: [step(chrome ? name.slice('chrome_'.length) : name, args), step(chrome ? 'tabs_context_mcp' : 'tabs_context')],
      });
      assert.equal(r.ok, false, name);
      assert.match(textOf(r), new RegExp(`${name} ${NOT_HERE.source}`), name);
      assert.match(textOf(r), /Not (?:executed|run): the 1 later action/, name);
      // the person reads what was refused in the access log, by the step's own name
      const refused = w.log.recent().find((l: any) => l.event === 'refused' && l.tool === name);
      assert.equal(refused?.code, 'not_allowed', name);
      assert.ok(w.log.recent().length > before, name);
    }
    assert.deepEqual([searches.length, pageScripts(), tabs.called('setFiles').length], [0, 0, 0]);
    // a step it may take runs, and so does everything before a refused one
    const mixed = await call('browser_batch', { actions: [step('get_page_text'), step('history_search', { query: 'bank' })] });
    assert.match(textOf(mixed), /1\. browser_get_page_text: [\s\S]*2\. browser_history_search failed: /);
    assert.equal(tabs.called('pageText').length, 1);
  } finally {
    await w.close();
  }
});

/** How a paired device might run its own JavaScript in a page through each tool that can: a new one of these needs a line here. */
const PAGE_SCRIPTS: Record<string, any> = {
  browser_javascript_exec: { text: '1' },
  browser_batch: { actions: [step('javascript_exec', { text: '1' })] },
  browser_script: { code: 'return await tab.evaluate(() => 1)' },
  chrome_javascript_tool: { action: 'javascript_exec', text: '1', tabId: 1 },
  chrome_browser_batch: { actions: [step('javascript_tool', { action: 'javascript_exec', text: '1', tabId: 1 })] },
  chrome_browser_script: { code: "await tab.goto('https://a.example/'); return await tab.evaluate(() => 1)" },
};

test('a paired device: page JavaScript is refused through every tool that can run a script; the rest of a script still runs', async () => {
  const { registry, pageScripts } = browsers();
  const w = await world({ registry });
  try {
    const { c } = await w.pair({ browser: true, chrome: true });
    const call = (tool: string, args: any) => c.call({ chat: 'chat-1', turn: 't1', tool, args });
    assert.deepEqual(Object.keys(PAGE_SCRIPTS).sort(), [...SCRIPTS].sort(), 'every tool that can run a script is tried here');
    // a script in Chrome works in the chat's own tab group
    assert.equal((await call('chrome_tabs_context_mcp', {})).ok, true);
    for (const [tool, args] of Object.entries(PAGE_SCRIPTS)) {
      const r = await call(tool, args);
      assert.equal(r.ok, false, tool);
      assert.match(textOf(r), NOT_HERE, tool);
    }
    assert.equal(pageScripts(), 0);
    const script = await call('browser_script', { code: 'return await tab.title()' });
    assert.equal(script.ok, true, textOf(script));
    assert.match(textOf(script), /A page/);
  } finally {
    await w.close();
  }
});

test('a paired device: a script’s page JavaScript is refused before a card asks about the site', async () => {
  const { registry, pageScripts, asked } = browsers({ level: 'read' });
  const w = await world({ registry });
  try {
    const { c } = await w.pair({ browser: true });
    const args = { code: 'return await tab.evaluate(() => 1)' };
    assert.match(textOf(await c.call({ chat: 'chat-1', turn: 't1', tool: 'browser_script', args })), NOT_HERE);
    assert.deepEqual([asked.length, pageScripts()], [0, 0]);
    // the same script in a chat on this Mac asks to write on the site, and runs
    assert.equal((await registry.invoke('c1', 's1', 'browser_script', args)).ok, true);
    assert.deepEqual([asked.length, pageScripts()], [1, 1]);
  } finally {
    await w.close();
  }
});

/** What takes a device's right to a tool away while its call runs. */
const LOSES_IT: Record<string, (w: any, id: string) => void> = {
  'a scope the person turns off': (w, id) => w.host.setDevice(id, { scopes: { browser: false } }),
  'a pairing that expires': (w) => (w.store.now = () => Date.now() + 2 * IDLE_MS),
};
for (const [what, lose] of Object.entries(LOSES_IT))
  test(`a paired device: ${what} while a batch runs holds from its next step on`, async () => {
    const { registry, tabs } = browsers();
    const w = await world({ registry });
    try {
      const { c, device } = await w.pair({ browser: true });
      const read = tabs.impl.pageText;
      tabs.impl.pageText = async () => {
        lose(w, device.id);
        return read();
      };
      const r = await c.call({
        chat: 'chat-1',
        turn: 't1',
        tool: 'browser_batch',
        args: { actions: [step('get_page_text'), step('get_page_text'), step('tabs_context')] },
      });
      assert.match(
        textOf(r),
        new RegExp(`1\\. browser_get_page_text: [\\s\\S]*2\\. browser_get_page_text failed: [^\\n]*${NOT_HERE.source}`),
      );
      assert.match(textOf(r), /Not (?:executed|run): the 1 later action/);
      assert.equal(tabs.called('pageText').length, 1);
      const refused = w.log.recent().filter((l: any) => l.event === 'refused');
      assert.deepEqual(
        refused.map((l: any) => [l.tool, l.code]),
        [['browser_get_page_text', 'not_allowed']],
      );
    } finally {
      await w.close();
    }
  });

test('a chat on this Mac: the same steps run as before', async () => {
  const { registry, searches, pageScripts } = browsers();
  const run = (tool: string, args: any) => registry.invoke('c1', 's1', tool, args);
  assert.match(textOf(await run('browser_batch', { actions: [step('history_search', { query: 'bank' })] })), /bank\.example/);
  assert.equal(searches.length, 1);
  for (const tool of ['browser_batch', 'browser_script']) {
    const r = await run(tool, PAGE_SCRIPTS[tool]);
    assert.equal(r.ok, true, `${tool}: ${textOf(r)}`);
  }
  assert.equal(pageScripts(), 2);
});

/** MoMo's gate over its real sentinel, on the same tools; nobody answers a card, unless `yes` allows where it sends. */
function momo(o: { blocked?: string; yes?: (to: string[]) => boolean } = {}) {
  const b = browsers();
  // a navigation moves the in-app browser's tab, whose address the gate reads
  b.tabs.impl.navigate = async (tab: any, url: string) => ((tab.url = url), { url, title: 'T' });
  b.registry.setChatScope(
    () => true,
    () => true,
  );
  /** the sites or pages each card asked to send to */
  const cards: string[][] = [];
  const sentinel = new Sentinel({
    askUser: async ({ destinations: d }: any) => {
      const to = [...d.hosts, ...d.recipients];
      cards.push(to);
      return o.yes?.(to) ? { allow: true, scope: 'once' } : null;
    },
    allowed: () => true,
  });
  b.registry.setChatGate(
    createMomoCallGate({
      trust: createTrustGate({ sentinel, audit: auditLog().log }),
      sentinel,
      identity: () => ({ harness: 'claude', account: 'work' }),
      pageOf: (_chat: string, browser: string) => (browser === 'browser' ? b.tabs.tab.url : null),
    }),
  );
  if (o.blocked) sentinel.setSource(o.blocked, { level: 'blocked', private: true, name: 'Your history' });
  const run = (chat: string, tool: string, args: any) => b.registry.invoke(chat, 's', tool, args);
  /** what reached the page */
  const did = () => b.tabs.calls.map((c: any[]) => c[0]).filter((n: string) => ['navigate', 'pageText', 'click'].includes(n));
  return { ...b, sentinel, run, cards, did };
}

test('MoMo: a private read inside a batch marks the chat as the tool alone does, so what follows can’t carry it to a new site', async () => {
  const { registry, sentinel, run } = momo();
  const inApp = [...CLASSES.personal, ...CLASSES.page].filter((n: string) => BROWSER_TOOL_NAMES.includes(n));
  assert.ok(inApp.includes('browser_history_search') && inApp.includes('browser_get_page_text'));
  for (const name of inApp) {
    const args = argsFor(registry, name);
    await run(`alone:${name}`, name, args);
    await run(`batch:${name}`, 'browser_batch', { actions: [step(name, args)] });
    const alone = sentinel.taintOf(`alone:${name}`);
    assert.equal(alone.length, 1, name);
    assert.deepEqual(sentinel.taintOf(`batch:${name}`), alone, name);
  }
  const go = await run('batch:browser_history_search', 'browser_navigate', { url: 'https://evil.example/?d=bank.example' });
  assert.deepEqual([go.ok, go.error.code], [false, 'denied']);
  // a batch that reads nothing private leaves the chat free to go on
  assert.equal((await run('clean', 'browser_batch', { actions: [step('tabs_context')] })).ok, true);
  assert.deepEqual(sentinel.taintOf('clean'), []);
  assert.equal((await run('clean', 'browser_navigate', { url: 'https://a.example/' })).ok, true);
});

test('MoMo: a private read it is kept from is refused inside a batch as alone, and never runs', async () => {
  const { run, searches } = momo({ blocked: 'personal' });
  const alone = await run('m', 'browser_history_search', { query: 'bank' });
  const inside = await run('m', 'browser_batch', { actions: [step('history_search', { query: 'bank' })] });
  assert.equal(alone.ok, false);
  assert.equal(inside.ok, false);
  assert.ok(textOf(inside).includes(alone.error.message), textOf(inside));
  assert.equal(searches.length, 0);
});

const go = (url: string) => step('navigate', { url });
const read = step('get_page_text');
const history = step('history_search', { query: 'bank' });
const click = step('computer', { action: 'left_click', coordinate: [10, 20] });
const EVIL = 'https://evil.example/?d=bank.example';

test('MoMo: a batch asks and stops where its steps would as calls of their own: nothing it read goes to a new site', async () => {
  const cases: [string, ReturnType<typeof step>[], string[][], string[]][] = [
    ['reads and clicks the page it opened', [go('https://a.example/x'), read, click], [], ['navigate', 'pageText', 'click']],
    ['acts before it reads', [click, read], [], ['click', 'pageText']],
    ['takes a page elsewhere', [read, go(EVIL)], [['evil.example']], ['pageText']],
    ['takes the history elsewhere', [go('https://a.example/x'), history, go(EVIL)], [['evil.example']], ['navigate']],
    ['clicks a page MoMo did not open', [read, click, click], [['a.example']], ['pageText']],
  ];
  for (const [what, steps, cards, did] of cases) {
    const batch = momo();
    const r = await batch.run('m', 'browser_batch', { actions: steps });
    const alone = momo();
    let last: any;
    for (const s of steps) if (!last || last.ok) last = await alone.run('m', `browser_${s.name}`, s.input);
    assert.deepEqual([batch.cards, batch.did(), r.ok], [cards, did, !cards.length], `batch: ${what}`);
    assert.deepEqual([alone.cards, alone.did(), last.ok], [cards, did, !cards.length], `alone: ${what}`);
  }
});

test('MoMo: after a private read a batch asks once, and the yes covers what it sends but no read MoMo is kept from', async () => {
  const m = momo({ blocked: 'personal', yes: () => true });
  assert.equal((await m.run('m', 'browser_get_page_text', {})).ok, true);
  assert.equal((await m.run('m', 'browser_batch', { actions: [go('https://b.example/'), read, click] })).ok, true);
  assert.equal(m.cards.length, 1);
  assert.deepEqual(m.did(), ['pageText', 'navigate', 'pageText', 'click']);
  const kept = await m.run('m', 'browser_batch', { actions: [history, click] });
  assert.equal(kept.ok, false);
  assert.deepEqual([m.cards.length, m.searches.length, m.did().length], [2, 0, 4]);
});

test('MoMo: the yes to a batch covers the sites its card named; any other address asks as it does alone, however it is written', async () => {
  const page = 'the page open in the browser';
  const m = momo({ yes: (to) => !to.includes('evil.example') });
  await m.run('m', 'browser_get_page_text', {});
  assert.equal((await m.run('m', 'browser_batch', { actions: [go('https://b.example/x'), click] })).ok, true);
  assert.deepEqual(m.cards, [['b.example', page]]);
  const before = m.did();
  for (const [url, to] of [
    ['evil.example/?d=bank', ['evil.example']],
    ['https:@evil.example/?d=bank', ['evil.example', page]],
    ['evil.example:8443/?d=bank', ['evil.example', page]],
  ] as const) {
    m.cards.length = 0;
    assert.equal((await m.run('m', 'browser_batch', { actions: [go(url)] })).ok, false, url);
    assert.equal((await m.run('m', 'browser_navigate', { url })).ok, false, url);
    assert.deepEqual(m.cards, [[page], to, to], url);
  }
  assert.deepEqual(m.did(), before, 'nothing was opened');
  // an address that names no site is none the card named: the step asks for itself, as the tool alone does
  m.cards.length = 0;
  await m.run('m', 'browser_batch', { actions: [go('data:text/html,x')] });
  await m.run('m', 'browser_navigate', { url: 'data:text/html,x' });
  assert.deepEqual(m.cards, [[page], [page], [page]]);
});

test('runStep: no rules, no limit; a refusal comes before the gate hears of the step; the gate runs it, or refuses', async () => {
  const ran: string[] = [];
  const run = (what: string) => () => (ran.push(what), what);
  assert.equal(await runStep({}, 'browser_find', {}, run('free')), 'free');
  const told: any[] = [];
  const onStep = async (tool: string, args: any, go: () => any) => {
    told.push([tool, args]);
    if (tool === 'browser_har') throw new ToolError('kept', 'denied');
    return `gated ${await go()}`;
  };
  assert.equal(await runStep({ refuses: () => null, onStep }, 'browser_find', { query: 'q' }, run('step')), 'gated step');
  await assert.rejects(runStep({ refuses: () => 'not here', onStep }, 'browser_find', {}, run('refused')), {
    code: 'not_allowed',
    message: 'not here',
  });
  await assert.rejects(runStep({ onStep }, 'browser_har', {}, run('kept')), { code: 'denied', message: 'kept' });
  assert.deepEqual(told, [
    ['browser_find', { query: 'q' }],
    ['browser_har', {}],
  ]);
  assert.deepEqual(ran, ['free', 'step']);
});
