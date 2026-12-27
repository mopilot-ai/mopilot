// CM-X47 / CM-X48 / CM-X49: browser_computer's wait for a text, a text to go away or an address (until_text, until_text_gone, until_url) on the
// built-in browser: how each ends, that it never holds the tab's queue, that a dialog, a take-over, a hand-over, Stop and a closed tab end it
// at once, and that inside browser_batch it has the batch's own signal. The tools run over a real BrowserTabs with a fake page agent, in virtual time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup as browser, tabOf, framedTab, drive, flush } from './support/browser-host-kit.ts';

const require = createRequire(import.meta.url);
const { createBrowserTools } = require('../electron/capabilities/browser/hostTools.cjs');
const { PageSnapshots } = require('../electron/capabilities/browser/pageDiff.cjs');

const grants = {
  anchor: () => 'full',
  peek: () => 'ok',
  require: async () => undefined,
  riskOf: () => ({ level: 'normal' }),
  act: async () => undefined,
};
const text = (out: any[]) => out.filter((c) => c.type === 'text').map((c) => c.text);

/** A page whose visible text and address the test changes, over the real host: `page.text` is what the agent's hasText looks in. */
function world(t: any, framed = false) {
  const h = browser(t);
  const tab = framed ? framedTab(t, h) : tabOf(h);
  tab.wc.url = 'https://a.test/page';
  const page = { text: 'Loading', frame: '', fails: 0, looks: 0 };
  tab.wc.ops.hasText = (args: any, session?: string) => {
    page.looks++;
    if (page.fails-- > 0) throw new Error('The page script crashed');
    const has = (s: string) => s.toLowerCase().includes(args.text.toLowerCase());
    return session === 'F1' ? { found: has(page.frame), frames: ['ref_20'] } : { found: has(page.text), frames: framed ? ['ref_10'] : [] };
  };
  tab.wc.ops.tree = () => ({ lines: ['- button "Add" [ref_1]'], frames: [], truncated: false });
  const tools = createBrowserTools({ tabs: h.tabs, grants, snapshots: new PageSnapshots() });
  const call = (name: string, args: any = {}, ctx: any = {}) =>
    tools.find((x: any) => x.name === name).handler(args, { chatId: 'c', segmentId: 's', ...ctx });
  const wait = (args: any, ctx?: any) => call('browser_computer', { action: 'wait', ...args }, ctx);
  /** After `ms` of the page's time, `f` happens. */
  const later = (ms: number, f: () => void) => setTimeout(f, ms);
  return { h, tab, page, call, wait, later };
}

test('CM-X47: a wait ends when the text shows, the text is gone or the address holds the part, and says how: met, already so, or not met in time', async (t) => {
  const w = world(t);
  const at = 'Tab tab_aaaaaa is at https://a.test/page';
  // already so when the wait began: no waiting, the limit is not spent
  assert.match(
    text(await drive(t, w.wait({ until_text: 'loading' })))[0],
    /^Already so: "loading" was on the page\. Tab tab_aaaaaa is at /,
  );
  assert.match(text(await drive(t, w.wait({ until_text_gone: 'Spinner' })))[0], /^Already so: "Spinner" was not on the page\. /);
  assert.match(text(await drive(t, w.wait({ until_url: '/page' })))[0], /^Already so: the address held "\/page"\. /);
  // met: the page changes while the wait polls; matched on visible text, ignoring case
  w.later(300, () => (w.page.text = 'Your ORDER placed'));
  assert.equal(
    text(await drive(t, w.wait({ until_text: 'order Placed', duration: 5 })))[0],
    `Met: "order Placed" appeared after 0.4 s. ${at}.`,
  );
  w.later(300, () => (w.page.text = 'Done'));
  assert.match(
    text(await drive(t, w.wait({ until_text_gone: 'order placed', duration: 5 })))[0],
    /^Met: "order placed" went away after 0\.\d s\. /,
  );
  w.later(300, () => (w.tab.wc.url = 'https://a.test/done?x=1'));
  assert.match(text(await drive(t, w.wait({ until_url: '/done', duration: 5 })))[0], /^Met: the address holds "\/done" after 0\.\d s\. /);
  // not met in time: the limit is what duration says (10 s when left out), and the answer says what still holds
  assert.match(text(await drive(t, w.wait({ until_text: 'Never', duration: 1 })))[0], /^Not met in 1 s: "Never" did not appear\. /);
  assert.match(
    text(await drive(t, w.wait({ until_text_gone: 'Done', duration: 0.5 })))[0],
    /^Not met in 0\.5 s: "Done" is still on the page\. /,
  );
  assert.match(
    text(await drive(t, w.wait({ until_url: '/nope', duration: 0 })))[0],
    /^Not met in 0 s: the address does not hold "\/nope"\. /,
  );
  const began = Date.now();
  assert.match(text(await drive(t, w.wait({ until_text: 'Never' }), { max: 20000 }))[0], /^Not met in 10 s: /);
  assert.ok(Date.now() - began >= 10000 && Date.now() - began < 10500, 'ten seconds without a duration');
  assert.match(
    text(await drive(t, w.wait({ until_text: 'Never', duration: 99 }), { max: 40000 }))[0],
    /^Not met in 30 s: /,
    'at most 30 seconds',
  );
});

test('CM-X47: a wait names one condition, a condition has text, and a plain wait is still seconds only', async (t) => {
  const w = world(t);
  await assert.rejects(w.wait({ until_text: 'a', until_url: 'b' }), {
    code: 'bad_args',
    message: /one of until_text, until_text_gone, until_url/,
  });
  await assert.rejects(w.wait({ until_text: '   ' }), { code: 'bad_args', message: /until_text needs some text/ });
  assert.equal(w.page.looks, 0, 'nothing was looked at');
  const plain = await drive(t, w.wait({ duration: 2 }));
  assert.match(text(plain)[0], /^Waited 2 seconds\. Tab tab_aaaaaa is at /);
  assert.equal(w.page.looks, 0, 'a plain wait reads nothing');
});

test('CM-X47: the text is looked for in the frames the agent reads, and a look that fails while the page changes is tried again', async (t) => {
  const w = world(t, true);
  w.page.frame = 'Card accepted';
  assert.match(text(await drive(t, w.wait({ until_text: 'card accepted' })))[0], /^Already so: "card accepted" was on the page\. /);
  assert.deepEqual(
    w.tab.wc.agentCalls.filter((c: any) => c.op === 'hasText').map((c: any) => c.sessionId ?? ''),
    ['', 'F1'],
    'the top frame, then the cross-origin frame its owner names',
  );
  // a look that fails (the page replaced its document) does not end the wait, nor count as the text being gone: the third look says so
  w.page.fails = 2;
  w.page.frame = '';
  assert.match(
    text(await drive(t, w.wait({ until_text_gone: 'Card accepted', duration: 5 })))[0],
    /^Met: "Card accepted" went away after 0\.4 s\. /,
  );
  w.later(300, () => (w.page.frame = 'Receipt ready'));
  assert.match(
    text(await drive(t, w.wait({ until_text: 'receipt ready', duration: 5 })))[0],
    /^Met: "receipt ready" appeared after 0\.4 s\. /,
  );
});

test('CM-X48: a wait never holds the tab: another action runs between its looks, and the wait goes on', async (t) => {
  const w = world(t);
  let done = false;
  const wait = w.wait({ until_text: 'Never', duration: 5 });
  wait.then(() => (done = true));
  await flush();
  t.mock.timers.tick(100);
  await flush();
  // an action queued now runs at once, not after the wait
  const acted = w.h.tabs.run(w.tab, async () => 'acted');
  await flush();
  assert.equal(await acted, 'acted');
  assert.equal(done, false, 'the wait is still going');
  assert.match(text(await drive(t, wait))[0], /^Not met in 5 s: /);
});

test('CM-X48: Stop, a dialog, a take-over, a hand-over to the user and a closed tab end a wait at once, with the refusal other actions get', async (t) => {
  const ends = async (name: string, code: string, change: (w: ReturnType<typeof world>, abort: () => void) => void, message?: RegExp) => {
    const w = world(t);
    const stop = new AbortController();
    let settled = false;
    const wait = w.wait({ until_text: 'Never', duration: 30 }, { signal: stop.signal });
    wait.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    t.mock.timers.tick(250);
    await flush();
    assert.equal(settled, false, `${name}: still waiting before`);
    change(w, () => stop.abort());
    const began = Date.now();
    await assert.rejects(drive(t, wait), (e: any) => {
      assert.equal(e.code, code, name);
      if (message) assert.match(e.message, message, name);
      return true;
    });
    assert.ok(Date.now() - began <= 250, `${name}: ended within one look, not at the 30 s limit`);
  };
  await ends('Stop', 'stopped', (_w, abort) => abort(), /Stopped by the user/);
  await ends('a dialog', 'dialog_open', (w) => (w.tab.dialog = { type: 'confirm', message: 'Leave?' }), /browser_handle_dialog/);
  await ends('a take-over', 'taken_over', (w) => (w.tab.takenOver = true), /took over/);
  await ends('a hand-over', 'signin_pending', (w) => w.h.tabs.requestSignin(w.tab, { reason: 'sign in' }), /user's turn on tab_aaaaaa/);
  await ends('a closed tab', 'tab_closed', (w) => w.tab.wc.destroy(), /was closed/);
});

test("CM-X49: a wait inside browser_batch runs as a step, ends with the batch's own signal, and a hand-over ends it as it does outside", async (t) => {
  const w = world(t);
  w.later(300, () => (w.page.text = 'Welcome back'));
  const ok = await drive(
    t,
    w.call('browser_batch', {
      actions: [
        { name: 'computer', input: { action: 'wait', until_text: 'welcome', duration: 5 } },
        { name: 'computer', input: { action: 'wait', until_url: '/page' } },
      ],
    }),
  );
  assert.match(text(ok)[0], /^1\. browser_computer: Met: "welcome" appeared after 0\.\d s\. /);
  assert.match(text(ok)[1], /^2\. browser_computer: Already so: the address held "\/page"\. /);
  // the batch's signal is the wait's: Stop mid-wait fails the batch there and the later step does not run
  const stop = new AbortController();
  const batch = w.call(
    'browser_batch',
    {
      actions: [
        { name: 'computer', input: { action: 'wait', until_text: 'Never', duration: 30 } },
        { name: 'computer', input: { action: 'scroll', scroll_direction: 'down' } },
      ],
    },
    { signal: stop.signal },
  );
  await flush();
  t.mock.timers.tick(250);
  await flush();
  stop.abort();
  await assert.rejects(drive(t, batch), {
    code: 'batch_failed',
    message: /1\. browser_computer failed: Stopped by the user[\s\S]*Not executed: the 1 later action\./,
  });
  // a hand-over during the wait ends the step with the refusal, and the batch with it
  const held = w.call('browser_batch', { actions: [{ name: 'computer', input: { action: 'wait', until_text: 'Never', duration: 30 } }] });
  await flush();
  t.mock.timers.tick(250);
  await flush();
  w.h.tabs.requestSignin(w.tab, { reason: 'sign in' });
  await assert.rejects(drive(t, held), { code: 'batch_failed', message: /1\. browser_computer failed: .*user's turn on tab_aaaaaa/ });
  // a limit beyond the schema's is a bad argument of the step
  await assert.rejects(
    w.call('browser_batch', { actions: [{ name: 'computer', input: { action: 'wait', until_text: 'x', duration: 31 } }] }),
    {
      code: 'batch_failed',
    },
  );
});
