// CM-Z48: in the user's Chrome, chrome_computer waits for a text, a text to go away or an address like the built-in browser's browser_computer does,
// answers a wait, a hover and a scroll into view with the page change while the page-diff switch is on, and does not click a ref that is covered or disabled.
// The registry, tools, relay and Chrome host are real; the extension and Chrome are fakes on loopback (tests/support/chrome-relay-kit.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageChrome, playExtension } from './support/chrome-relay-kit.ts';

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { registerChromeTools } = require('../electron/capabilities/browser/chromeTools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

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

/** Chrome with a page that shows `page.text`, whose control ref_2 `page.hit` says is covered or disabled, and whose tree is `page.lines`. */
function world(diff: boolean) {
  const x = playExtension();
  pageChrome(x);
  const page: any = { text: 'Loading', lines: PAGE, hit: { cover: null, disabled: false } };
  x.chrome.cdp['Runtime.evaluate'] = (p: any) => {
    const e = String(p.expression);
    if (e.includes('navigator.userAgent')) return { result: { value: 'Chrome/140' } };
    const value = e.includes('.call("hasText"')
      ? { found: page.text.toLowerCase().includes(JSON.parse(/"text":("[^"]*")/.exec(e)![1]).toLowerCase()), frames: [] }
      : e.includes('.call("locate"')
        ? { x: 10, y: 20, w: 50, h: 20, content: { x: 10, y: 20 }, tag: 'button', name: 'Add', ...page.hit }
        : { quietMs: 1000, visibility: 'visible', lines: page.lines, truncated: false };
    return { result: { value: { value, seq: 0 } } };
  };
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  relays.push(relay);
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: () => image } });
  const registry = new Registry();
  const off = registerChromeTools(registry, { tabs, grants, pageTree: () => true, pageDiff: () => diff });
  const call = async (name: string, args: any = {}) => {
    const res = await registry.invoke('c', 'thread', `chrome_${name}`, args);
    if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code });
    return res.content as any[];
  };
  const id = async () => {
    await call('tabs_context_mcp');
    return tabs.current('c').wc.tabId as number;
  };
  return { call, id, page, off, x, tabs };
}

test('CM-Z48: chrome_computer takes until_text, until_text_gone and until_url, and a wait ends as in the built-in browser', async () => {
  const w = world(true);
  const tabId = await w.id();
  assert.match(
    text(await w.call('computer', { action: 'wait', until_text: 'loading', tabId })),
    /^Already so: "loading" was on the page\./,
  );
  setTimeout(() => (w.page.text = 'Order placed'), 100);
  assert.match(
    text(await w.call('computer', { action: 'wait', until_text: 'order placed', duration: 3, tabId })),
    /Met: "order placed" appeared after 0\.\d s\./,
  );
  setTimeout(() => (w.page.text = 'Done'), 100);
  assert.match(
    text(await w.call('computer', { action: 'wait', until_text_gone: 'order placed', duration: 3, tabId })),
    /Met: "order placed" went away after 0\.\d s\./,
  );
  assert.match(
    text(await w.call('computer', { action: 'wait', until_text: 'never', duration: 0.3, tabId })),
    /Not met in 0\.3 s: "never" did not appear\./,
  );
  assert.match(
    text(await w.call('computer', { action: 'wait', until_url: 'example', duration: 0, tabId })),
    /Not met in 0 s: the address does not hold "example"\./,
  );
  await assert.rejects(w.call('computer', { action: 'wait', until_text: 'a', until_url: 'b', tabId }), { code: 'bad_args' });
  // inside chrome_browser_batch the wait is a step
  const batch = text(
    await w.call('browser_batch', { actions: [{ name: 'computer', input: { action: 'wait', until_text: 'done', tabId } }] }),
  );
  assert.match(batch, /Already so: "done" was on the page\./);
  w.off();
});

test('CM-Z48: a wait, a hover and a scroll into view answer with the page change in Chrome while the page-diff switch is on, and as before when it is off', async () => {
  for (const diff of [true, false]) {
    const w = world(diff);
    const tabId = await w.id();
    await w.call('read_page', { tabId });
    for (const args of [
      { action: 'wait', duration: 0 },
      { action: 'hover', coordinate: [1, 1] },
      { action: 'scroll_to', ref: 'ref_2' },
    ]) {
      w.page.lines = ['- button "Add" [pressed] [ref_2]', '- link "Help" [ref_3]'];
      const out = text(await w.call('computer', { ...args, tabId }));
      if (diff) assert.match(out, /<page_diff>\n~ button "Add" \[pressed\] \[ref_2\]\n<\/page_diff>/, args.action);
      else assert.doesNotMatch(out, /<page_(?:diff|tree)>/, args.action);
      w.page.lines = PAGE;
      await w.call('read_page', { tabId });
    }
    w.off();
  }
});

test('CM-Z48: a click on a ref that is covered or disabled in Chrome is not made, and says what is in front or that it is disabled', async () => {
  const w = world(true);
  const tabId = await w.id();
  await w.call('read_page', { tabId });
  const clicks = () =>
    w.x.chrome.log.filter((l: any) => l[0] === 'chrome.debugger.sendCommand' && l[1][1] === 'Input.dispatchMouseEvent').length;
  w.page.hit = { cover: 'dialog "Cookies"', bar: 'covered' };
  await assert.rejects(w.call('computer', { action: 'left_click', ref: 'ref_2', tabId }), {
    code: 'not_clickable',
    message:
      /^Not clicked: dialog "Cookies" is in front of ref_2 "Add"\. Close or move it, or click \(\d+, \d+\) to click what is in front\.$/,
  });
  w.page.hit = { cover: null, bar: 'disabled' };
  await assert.rejects(w.call('computer', { action: 'left_click', ref: 'ref_2', tabId }), {
    code: 'not_clickable',
    message: /^Not clicked: ref_2 "Add" is disabled\.$/,
  });
  assert.equal(clicks(), 0, 'nothing was clicked');
  w.page.hit = { cover: null, bar: null };
  assert.match(text(await w.call('computer', { action: 'left_click', ref: 'ref_2', tabId })), /left click at \(10, 20\) on ref_2 "Add"\./);
  assert.ok(clicks() > 0);
  w.off();
});
