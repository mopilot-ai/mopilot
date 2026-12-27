// CM-X52 to CM-X54 (and CM-Z49): after a call, one line for the uncaught page errors and one for the failed requests to the page's own site that the model
// does not know yet; one line, once per page, on a page that asks for a sign-in (no line when the hand-off tool is not shown to the chat); and none of it costs a
// request on a page that has no such field. The registry, tools, relay and Chrome host are real; the extension and Chrome are fakes on loopback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension } from './support/chrome-relay-kit.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools } = require('../electron/capabilities/browser/chromeTools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { doing, REACH_MS } = require('../electron/capabilities/browser/pageProblems.cjs');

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
  anchor: () => 'full',
  peek: () => 'ok',
  require: async () => undefined,
  riskOf: () => ({ level: 'normal' }),
  act: async () => undefined,
};
const text = (out: any[]) => out.map((c) => c.text).join('\n');
const PAGE = ['- button "Add" [ref_2]', '- link "Help" [ref_3]'];

/** The commands by which a page hears of an action; an evaluation is one when it runs the agent's own JavaScript, or the page agent's fill or scroll. */
const HEARD = [
  'Input.dispatchMouseEvent',
  'Input.dispatchKeyEvent',
  'Input.insertText',
  'Page.navigate',
  'Page.reload',
  'Page.handleJavaScriptDialog',
  'Emulation.setDeviceMetricsOverride',
  'Emulation.setEmulatedMedia',
  'Runtime.evaluate',
];

/**
 * Chrome with a page whose tree is `page.lines` (`page.credential`: it holds a password field) and whose answer to the agent's JavaScript is `page.script`.
 * `onClick` runs inside the click's CDP command, `onLoad` as a page opens, `onAct` as the page hears of any action, before the command is answered.
 */
function world(o: { diff?: boolean; hide?: boolean } = {}) {
  const x = playExtension();
  pageChrome(x);
  const page: any = { lines: PAGE, credential: false, script: { result: { type: 'undefined' } }, trees: 0 };
  for (const on of ['onClick', 'onLoad', 'onAct']) page[on] = (_emit: any) => {};
  const emitTo = (tabId: number) => (method: string, params: any) =>
    (x.connections.at(-1) as any).event('chrome.debugger.onEvent', { tabId }, method, params);
  x.chrome.cdp['Input.dispatchMouseEvent'] = (_p: any, t: any) => {
    page.onClick(emitTo(t.tabId));
    return {};
  };
  const navigate = x.chrome.cdp['Page.navigate'];
  x.chrome.cdp['Page.navigate'] = (p: any, t: any, ext: any) =>
    navigate(p, t, {
      event: (...e: any[]) => {
        ext.event(...e);
        if (e[2] === 'Page.frameNavigated') page.onLoad((method: string, params: any) => ext.event(e[0], e[1], method, params));
      },
    });
  const evaluate = x.chrome.cdp['Runtime.evaluate'];
  x.chrome.cdp['Runtime.evaluate'] = (p: any, t: any) => {
    if (p.userGesture) return page.script;
    if (String(p.expression).includes('.call("hasText"')) return { result: { value: { value: { found: false, frames: [] }, seq: 0 } } };
    if (!String(p.expression).includes('.call("tree"')) return evaluate(p, t);
    page.trees++;
    return {
      result: {
        value: {
          value: { quietMs: 1000, visibility: 'visible', lines: page.lines, truncated: false, credential: page.credential },
          seq: 0,
        },
      },
    };
  };
  x.chrome.cdp['Page.reload'] = (_p: any, t: any, ext: any) => x.chrome.cdp['Page.navigate']({ url: 'https://a.example/again' }, t, ext);
  for (const method of HEARD) {
    const answer = x.chrome.cdp[method] ?? (() => ({}));
    x.chrome.cdp[method] = (p: any, t: any, ext: any) => {
      if (method !== 'Runtime.evaluate' || p.userGesture || /\.call\("(formInput|scrollTo)"/.test(p.expression))
        page.onAct(emitTo(t.tabId));
      return answer(p, t, ext);
    };
  }
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image } });
  const registry = new Registry();
  if (o.hide) registry.setHidden((name: string) => name === 'chrome_request_signin');
  const off = registerChromeTools(registry, { tabs, grants, pageTree: () => true, pageDiff: () => o.diff ?? true });
  const call = async (name: string, args: any = {}) => {
    const res = await registry.invoke('c', 'thread', `chrome_${name}`, args);
    if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code });
    return res.content as any[];
  };
  const id = async () => {
    await call('tabs_context_mcp');
    return tabs.current('c').wc.tabId as number;
  };
  /** The page of `tab` (the current one) sends the request `requestId` that `tell` tells of, with no action of a call under way: MoPilot has heard of it before the next one begins. */
  const later = async (requestId: string, tell: (emit: any) => void, tab = tabs.current('c')) => {
    tell(emitTo(tab.wc.tabId));
    const sent = () => [...tab.network.values()].find((r: any) => r.id === requestId);
    await waitFor(() => sent()?.ms != null && Date.now() > sent().started + sent().ms, 'the request to be heard of');
  };
  return { call, id, page, off, x, tabs, registry, later, emitTo };
}

/** A request the site refuses with no body, as Chrome tells of it: its page looks at the status alone, and the request ends as cancelled. */
const fail =
  (requestId: string, url: string, status: number, method = 'GET', type = 'Fetch') =>
  (emit: any) => {
    emit('Network.requestWillBeSent', { requestId, request: { method, url }, type });
    emit('Network.responseReceived', { requestId, response: { status, mimeType: '' } });
    if (type === 'Document') emit('Network.loadingFinished', { requestId });
    else emit('Network.loadingFailed', { requestId, errorText: 'net::ERR_ABORTED', canceled: true });
  };
/** Moves the clock on until nothing done so far reaches what comes next. */
function clock(t: any) {
  const now = Date.now;
  let ahead = 0;
  t.mock.method(Date, 'now', () => now() + ahead);
  return () => {
    ahead += REACH_MS + 1;
  };
}
/** The next call begins in a later millisecond than what the last one broke. */
const nextCall = async () => {
  const now = Date.now();
  await waitFor(() => Date.now() > now, 'the clock to move on');
};
const thrown = (description: string) => (emit: any) =>
  emit('Runtime.exceptionThrown', {
    exceptionDetails: { text: 'Uncaught', exception: { description }, url: 'https://a.example/app.js', lineNumber: 4 },
  });

test("CM-X52: an action in the user's Chrome ends with one line for the uncaught errors and one for the failed requests it caused, and no line for what failed before it", async () => {
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/cart', tabId });
  w.page.onClick = (emit: any) => {
    thrown('TypeError: cart is undefined\n    at https://a.example/app.js:5:1')(emit);
    fail('r1', 'https://api.a.example/orders/' + 'q'.repeat(40) + '?token=SECRET&x=1', 500, 'POST')(emit);
    fail('r2', 'https://ads.other.org/p', 404)(emit);
    emit('Network.requestWillBeSent', { requestId: 'r3', request: { method: 'GET', url: 'https://a.example/ok' }, type: 'Fetch' });
    emit('Network.responseReceived', { requestId: 'r3', response: { status: 200, mimeType: 'text/plain' } });
    emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'only a console.error' }] });
  };
  const out = text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId }));
  assert.match(out, /^Page errors \(1\): TypeError: cart is undefined\.$/m);
  assert.match(out, /^Failed requests \(1\): POST \/orders\/:id 500\.$/m);
  assert.doesNotMatch(out, /SECRET|ads\.other|console\.error|qqqq/);
  // a second try that is refused the same way is told again: it must not look as if it went through
  w.page.onClick = fail('r4', 'https://api.a.example/orders/' + 'q'.repeat(40) + '?token=other', 500, 'POST');
  assert.match(
    text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId })),
    /^Failed requests \(1\): POST \/orders\/:id 500\.$/m,
  );
  // nothing broke: no line
  w.page.onClick = () => {};
  assert.doesNotMatch(text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId })), /Page errors|Failed requests/);
  // the page change is still there, before the lines
  w.page.onClick = thrown('boom');
  w.page.lines = ['- button "Add" [pressed] [ref_2]', '- link "Help" [ref_3]'];
  const again = text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId }));
  assert.match(again, /<\/page_(?:diff|tree)>\nPage errors \(1\): boom\./);
  w.off();
});

test('CM-X52: what a page does each time it is opened is told the first time only', async () => {
  const w = world();
  const tabId = await w.id();
  let n = 0;
  w.page.onLoad = (emit: any) => {
    thrown('Error: no ads')(emit);
    fail(`load${++n}`, 'https://a.example/ads', 404)(emit);
  };
  const first = text(await w.call('navigate', { url: 'https://a.example/cart', tabId }));
  assert.match(first, /^Page errors \(1\): Error: no ads\.$/m);
  assert.match(first, /^Failed requests \(1\): GET \/ads 404\.$/m);
  assert.doesNotMatch(text(await w.call('navigate', { url: 'https://a.example/help', tabId })), /Page errors|Failed requests/);
  w.off();
});

test('CM-X52: a save the page sends after the answer to the click is told with the next answer, each time it is refused, and a read tells it too', async () => {
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  for (const [k, next] of [
    [1, () => w.call('read_page', { tabId })],
    [2, () => w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId })],
  ] as [number, () => Promise<any[]>][]) {
    const clicked = text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId }));
    assert.doesNotMatch(clicked, /Failed requests/);
    await w.later(`late${k}`, fail(`late${k}`, 'https://a.example/save', 500, 'POST'));
    assert.match(text(await next()), /^Failed requests \(1\): POST \/save 500 \(from before this call\)\.$/m, `refusal ${k}`);
  }
  assert.doesNotMatch(text(await w.call('read_page', { tabId })), /Failed requests/, 'each once');
  assert.match(text(await w.call('read_network_requests', { tabId })), /^late2 POST 500 Fetch https:\/\/a\.example\/save \d+ms$/m);
  w.off();
});

test('CM-X52: a page that answers 500 each time it is opened says so each time', async () => {
  const w = world();
  const tabId = await w.id();
  let n = 0;
  w.page.onLoad = (emit: any) => fail(`doc${++n}`, 'https://a.example/cart', 500, 'GET', 'Document')(emit);
  for (const k of [1, 2])
    assert.match(
      text(await w.call('navigate', { url: 'https://a.example/cart', tabId })),
      /^Failed requests \(1\): GET \/cart 500\.$/m,
      `navigation ${k}`,
    );
  w.off();
});

test('CM-X52: a call that fails after it acted leaves what broke to the next answer, also the status of a page the site refused with nothing in it: the failure names only an error', async () => {
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  w.page.onLoad = (emit: any) => {
    fail('list', 'https://a.example/items', 500)(emit);
    emit('Network.requestWillBeSent', { requestId: 'doc', request: { method: 'GET', url: 'https://a.example/down' }, type: 'Document' });
    emit('Network.responseReceived', { requestId: 'doc', response: { status: 410, mimeType: '' } });
    emit('Network.loadingFailed', { requestId: 'doc', errorText: 'net::ERR_HTTP_RESPONSE_CODE_FAILURE' });
    emit('Page.frameNavigated', { frame: { url: 'chrome-error://chromewebdata/', unreachableUrl: 'https://a.example/down' } });
  };
  const failed = await w.registry.invoke('c', 'thread', 'chrome_navigate', { url: 'https://a.example/down', tabId });
  assert.match(failed.error.message, /^Couldn't load this page/);
  assert.doesNotMatch(failed.error.message, /Failed requests/);
  await nextCall();
  const next = text(await w.call('read_page', { tabId }));
  assert.match(next, /^Failed requests \(2\): GET \/items 500 \(from before this call\); GET \/down 410 \(from before this call\)\.$/m);
  assert.match(text(await w.call('read_network_requests', { tabId })), /^doc GET 410 failed \(net::ERR_\w+\) Document /m);
  w.off();
});

test('CM-X52: a batch tells what broke in each tab it worked in, on the site the tab was on then', async () => {
  for (const diff of [true, false]) {
    const w = world({ diff });
    const one = await w.id();
    await w.call('navigate', { url: 'https://a.example/form', tabId: one });
    await w.call('tabs_create_mcp');
    const two = w.tabs.current('c').wc.tabId as number;
    await w.call('navigate', { url: 'https://b.example/list', tabId: two });
    let n = 0;
    w.page.onClick = (emit: any) => fail(`r${++n}`, 'https://a.example/save', 500, 'POST')(emit);
    const click = { name: 'computer', input: { action: 'left_click', coordinate: [10, 10], tabId: one } };
    const away = { name: 'navigate', input: { url: 'https://c.example/', tabId: one } };
    const look = { name: 'computer', input: { action: 'hover', coordinate: [10, 10], tabId: two } };
    const out = text(await w.call('browser_batch', { actions: [click, away, look] }));
    assert.equal(out.match(/POST (a\.example)?\/save 500/g)?.length, 1, `diff ${diff}: ${out}`);
    // with the switch on, once at the end, by the tab's id: the batch ended in the other one
    if (diff) assert.match(out, new RegExp(`^In ${one}: Failed requests \\(1\\): POST a\\.example/save 500\\.$`, 'm'));
    w.off();
  }
});

test('CM-X52: what breaks while a batch waits is the batch’s to tell, also when another call looks at the chat’s tabs meanwhile', async () => {
  const w = world();
  const one = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId: one });
  const form = w.tabs.current('c');
  await w.call('tabs_create_mcp');
  const two = w.tabs.current('c').wc.tabId as number;
  let clicked = false;
  w.page.onClick = () => (clicked = true);
  const step = (input: any) => ({ name: 'computer', input: { ...input, tabId: one } });
  const batch = w.call('browser_batch', {
    actions: [step({ action: 'left_click', coordinate: [10, 10] }), step({ action: 'wait', duration: 1.5 })],
  });
  await waitFor(() => clicked && form.acting === 0, 'the batch to wait');
  thrown('Error: not saved')(w.emitTo(one));
  await w.later('items', fail('items', 'https://a.example/items', 500), form);
  assert.doesNotMatch(text(await w.call('read_page', { tabId: two })), /Page errors|Failed requests/);
  const out = text(await batch);
  assert.match(out, /^Page errors \(1\): Error: not saved\.$/m);
  assert.match(out, /^Failed requests \(1\): GET \/items 500\.$/m);
  w.off();
});

test('CM-X52: a batch is one call: what a step set off in one tab is told however long the steps in another take', async (t) => {
  const pass = clock(t);
  const w = world();
  const one = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId: one });
  const form = w.tabs.current('c');
  await w.call('tabs_create_mcp');
  const list = w.tabs.current('c');
  const two = list.wc.tabId as number;
  await w.call('navigate', { url: 'https://a.example/list', tabId: two });
  pass();
  assert.deepEqual([doing(form), doing(list)], ['page', 'page']);
  const batch = w.call('browser_batch', {
    actions: [
      { name: 'computer', input: { action: 'left_click', coordinate: [10, 10], tabId: one } },
      { name: 'computer', input: { action: 'wait', duration: 0.5, tabId: two } },
    ],
  });
  await waitFor(() => doing(list) === 'action', 'the wait in the other tab');
  pass();
  thrown('Error: not saved')(w.emitTo(one));
  assert.match(text(await batch), new RegExp(`^In ${one}: Page errors \\(1\\): Error: not saved\\.$`, 'm'));
  w.off();
});

test('CM-X52: a request is the action’s that sent it, also when the site sends it on to another address after that', async (t) => {
  const pass = clock(t);
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  const asks = (method: string, url: string, more: any = {}) => ({ requestId: 'login', request: { method, url }, type: 'Fetch', ...more });
  w.page.onClick = (emit: any) => emit('Network.requestWillBeSent', asks('POST', 'https://a.example/login'));
  assert.doesNotMatch(text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId })), /Failed requests/);
  pass();
  await w.later('login', (emit: any) => {
    emit('Network.requestWillBeSent', asks('GET', 'https://a.example/welcome', { redirectResponse: { status: 302 } }));
    emit('Network.responseReceived', { requestId: 'login', response: { status: 500, mimeType: 'text/html' } });
    emit('Network.loadingFinished', { requestId: 'login' });
  });
  assert.match(text(await w.call('read_page', { tabId })), /^Failed requests \(1\): GET \/welcome 500 \(from before this call\)\.$/m);
  w.off();
});

test('CM-X52: an error Chrome tells of again as the next turn attaches is neither told again nor listed twice, and does not hide that the next click breaks the same way', async (t) => {
  const pass = clock(t);
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  /** What Chrome keeps of the page: it tells of all of it whenever Runtime is enabled. */
  const kept: any[] = [];
  w.x.chrome.cdp['Runtime.enable'] = (_p: any, to: any) => {
    for (const e of kept) w.emitTo(to.tabId)('Runtime.exceptionThrown', e);
    return {};
  };
  w.page.onClick = (emit: any) => {
    const exceptionDetails = { text: 'Uncaught', exception: { description: 'Error: not saved' } };
    kept.push({ timestamp: Date.now(), exceptionDetails });
    emit('Runtime.exceptionThrown', kept.at(-1));
  };
  const click = async () => text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId }));
  const listed = async () => text(await w.call('read_console_messages', { tabId })).split('not saved').length - 1;
  assert.match(await click(), /^Page errors \(1\): Error: not saved\.$/m);
  const before = await listed();
  await w.tabs.turnEnded('c');
  pass();
  // before the next turn the user tried it themselves
  kept.push({ ...kept[0], timestamp: Date.now() });
  pass();
  assert.doesNotMatch(text(await w.call('read_page', { tabId })), /Page errors/);
  assert.equal(await listed(), before + 1);
  assert.match(await click(), /^Page errors \(1\): Error: not saved\.$/m);
  w.off();
});

test('CM-X52: what page JavaScript broke before it threw comes with the next answer', async () => {
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  w.page.onAct = (emit: any) => (thrown('Error: not saved')(emit), fail('items', 'https://a.example/items', 500)(emit));
  w.page.script = { exceptionDetails: { exception: { description: 'Error: stop' } } };
  const failed = await w.registry.invoke('c', 'thread', 'chrome_javascript_tool', { action: 'javascript_exec', text: 'save()', tabId });
  assert.match(failed.error.message, /^JavaScript error: Error: stop/);
  await nextCall();
  const next = text(await w.call('read_page', { tabId }));
  assert.match(next, /^Page errors \(1\): Error: not saved \(from before this call\)\.$/m);
  assert.match(next, /^Failed requests \(1\): GET \/items 500 \(from before this call\)\.$/m);
  w.off();
});

test('CM-X52: every tool that acts on a page tells what broke the moment the page heard of the action, and a wait what broke meanwhile', async (t) => {
  const pass = clock(t);
  const w = world();
  const tabId = await w.id();
  await w.call('navigate', { url: 'https://a.example/form', tabId });
  await w.call('read_page', { tabId });
  const coordinate = [10, 10];
  /** How each acting tool is called. A new one belongs here, or in `elsewhere` when a page hears of it only through these tools or by a command that tests/tabEntries.test.ts names. */
  const acts: Record<string, any[]> = {
    computer: [
      { action: 'left_click', coordinate },
      { action: 'left_click_drag', start_coordinate: [5, 5], coordinate },
      { action: 'type', text: 'x' },
      { action: 'key', text: 'Enter' },
      { action: 'scroll', coordinate, scroll_direction: 'down' },
      { action: 'scroll_to', ref: 'ref_2' },
      { action: 'hover', coordinate },
      { action: 'wait', duration: 0.5 },
      { action: 'wait', until_text: 'Saved', duration: 1 },
    ],
    form_input: [{ ref: 'ref_2', value: 'x' }],
    javascript_tool: [{ action: 'javascript_exec', text: 'save()' }],
    navigate: [{ url: 'https://a.example/next' }, { url: 'reload' }],
    handle_dialog: [{ accept: true }],
    // it observes for the user, but the page hears of it
    resize_window: [{ width: 600, height: 800 }, { color_scheme: 'dark' }],
  };
  const elsewhere = ['file_upload', 'upload_image', 'page_tool', 'browser_script', 'browser_batch'];
  const acting = w.registry.list({ chatId: 'c' }).filter((t: any) => t.policy !== 'observe');
  assert.deepEqual(
    acting.map((t: any) => t.name.replace(/^chrome_/, '')).filter((name: string) => !(name in acts) && !elsewhere.includes(name)),
    [],
  );
  let n = 0;
  for (const [name, inputs] of Object.entries(acts))
    for (const input of inputs) {
      const boom = `boom ${++n}`;
      const wait = input.action === 'wait';
      w.page.onAct = (emit: any) => {
        w.page.onAct = () => {};
        thrown(boom)(emit);
      };
      if (wait) setTimeout(() => thrown(boom)(w.emitTo(tabId)), 300);
      if (name === 'handle_dialog') {
        w.emitTo(tabId)('Page.javascriptDialogOpening', { type: 'confirm', message: 'Sure?', url: 'https://a.example/' });
        await waitFor(() => w.tabs.current('c').dialog, 'the dialog');
      }
      pass(); // no action before this one says whose doing it is
      const out = text(await w.call(name, { ...input, tabId }));
      assert.match(out, new RegExp(`^Page errors \\(1\\): ${boom}\\.$`, 'm'), `${name} ${JSON.stringify(input)}`);
    }
  w.off();
});

test('CM-X52: the lines come in chrome_browser_batch once after the last step, and with the page-diff switch off', async () => {
  for (const diff of [true, false]) {
    const w = world({ diff });
    const tabId = await w.id();
    await w.call('navigate', { url: 'https://a.example/cart', tabId });
    // each click throws a different error: one thrown the same way before the action is not news
    let n = 0;
    w.page.onClick = (emit: any) => thrown(`batch boom ${++n}`)(emit);
    const step = { name: 'computer', input: { action: 'left_click', coordinate: [10, 10], tabId } };
    const out = text(await w.call('browser_batch', { actions: [step, step] }));
    assert.equal(out.match(/Page errors/g)?.length, diff ? 1 : 2, `once after the steps, or after each when off (diff ${diff})`);
    w.page.onClick = thrown('single boom');
    const single = text(await w.call('computer', { action: 'left_click', coordinate: [10, 10], tabId }));
    assert.match(single, /Page errors \(1\): single boom\./, `a single action (diff ${diff})`);
    w.off();
  }
});

test('CM-X53: a page that asks for a sign-in says so once, naming the hand-off tool, and the read costs no extra request', async () => {
  const w = world();
  const tabId = await w.id();
  w.page.credential = false;
  const trees = async (args: any) => {
    const before = w.page.trees;
    const out = text(await w.call('read_page', { tabId, ...args }));
    return { out, n: w.page.trees - before };
  };
  const plain = await trees({});
  assert.doesNotMatch(plain.out, /asks for a sign-in/);
  w.page.credential = true;
  const first = await trees({});
  assert.match(first.out, /This page asks for a sign-in\. Never type a password: hand the tab to the user with request_signin\./);
  assert.equal(first.n, plain.n, 'the same number of page reads as a page with no such field');
  assert.doesNotMatch((await trees({})).out, /asks for a sign-in/, 'once per page');
  assert.doesNotMatch((await trees({ ref_id: 'ref_2' })).out, /asks for a sign-in/, 'a read of one part says nothing');
  // another page asks again, and a navigation that lands on it says so through the page view
  await w.call('navigate', { url: 'https://a.example/login', tabId });
  w.page.credential = true;
  assert.match(text(await w.call('navigate', { url: 'https://b.example/login', tabId })), /asks for a sign-in/);
  w.off();
});

test('CM-X53: no sign-in line when the chat is not shown the hand-off tool', async () => {
  const w = world({ hide: true });
  const tabId = await w.id();
  w.page.credential = true;
  assert.doesNotMatch(text(await w.call('read_page', { tabId })), /asks for a sign-in/);
  w.off();
});

test("CM-Z49: chrome_resize_window takes a color_scheme without a size and emulates prefers-color-scheme in the user's Chrome", async () => {
  const w = world();
  const tabId = await w.id();
  const out = text(await w.call('resize_window', { color_scheme: 'dark', tabId }));
  assert.match(out, /^Emulating a dark color scheme \(prefers-color-scheme\)\./);
  const sent = w.x.chrome.log.filter((l: any) => l[0] === 'chrome.debugger.sendCommand' && l[1][1] === 'Emulation.setEmulatedMedia');
  assert.deepEqual(
    sent.map((l: any) => l[1][2]),
    [{ features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
  );
  await assert.rejects(w.call('resize_window', { tabId }), { code: 'bad_args' });
  w.off();
});
