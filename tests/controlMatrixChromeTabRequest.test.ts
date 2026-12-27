// The control matrix (docs/control-plane/matrix.md), stream Z: chrome_request_tab. The agent asks for a tab; the extension shows its own page where the user picks one or says no; only that click mints the grant; nothing about the user's other tabs reaches main; every end closes the page, the strip and the notice. Real Sessions, ShareRequests, ChromeRelay/ChromeLink, TabRequests, tools registry, controller and needs-you over an in-memory transport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { asked, pageOf, pages, pick, setup, until } from './support/chrome-tab-request-kit.ts';
import { waitFor } from './support/waitFor.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/', 'electron/session/', 'shared/'];

const require = createRequire(import.meta.url);
const { CHROME_TOOL_NAMES } = require('../electron/capabilities/browser/chromeTools.cjs');
const { needsOpen } = require('../electron/session/needsYou.cjs');
const { TabRequests } = require('../electron/capabilities/browser/chromeTabRequest.cjs');
const { allowed } = require('../electron/computerAccess/allowlist.cjs');
const { TAB_REQUEST_CAPABILITY } = await import('../electron/chrome-extension/src/protocol.mjs');

test('CM-Z60: the tool is offered only while the extension can ask, and a paired device or MoMo chat may not call it', async (t) => {
  const old = await setup(t, { capabilities: ['panel-tab-admission-v1'] });
  assert.equal(CHROME_TOOL_NAMES.includes('chrome_request_tab'), true);
  assert.equal(old.tabs.shares.capable(), false);
  assert.deepEqual(
    old.registry
      .list({ chatId: 'a' })
      .map((x: any) => x.name)
      .filter((n: string) => n === 'chrome_request_tab'),
    [],
    'an older extension is not offered a tool it cannot use',
  );
  const w = await setup(t);
  assert.equal(w.tabs.shares.capable(), true);
  assert.ok(w.registry.list({ chatId: 'a' }).some((x: any) => x.name === 'chrome_request_tab'));
  assert.equal(TAB_REQUEST_CAPABILITY, 'tab-request-v1');
  // the request would show on this Mac, to someone who may not be there
  assert.equal(allowed('chrome_request_tab', 'phone'), false);
  assert.equal(allowed('chrome_request_signin', 'phone'), false);
  const refused = await w.call({});
  assert.deepEqual([refused.ok, refused.error.code], [false, 'bad_args'], 'a request names a reason');
  // the wait for the user is no step of a batch: the steps before it stand, and none after it runs
  const batch = await w.registry.invoke('a', 'thread', 'chrome_browser_batch', {
    actions: [
      { name: 'request_tab', input: { reason: 'the draft' } },
      { name: 'tabs_context_mcp', input: {} },
    ],
  });
  assert.equal(
    batch.error.message,
    'Action 1 (request_tab) failed: request_tab runs on its own, not in a batch. Not run: the 1 later action.',
  );
});

test('CM-Z60: the user picks a tab in the extension’s page: one click grants it, the chat gets it, and the page, strip and notice go', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft', { title: 'Quarterly draft' });
  w.tab('other', { title: 'Private mail' });
  w.tab('settings', { url: 'chrome://settings/' });
  const [res] = await asked(w);
  // while the user is asked: the page, a line in the chat, the notice, the strip's entry
  assert.equal(pages(w).length, 1);
  assert.equal(w.notices.length, 1);
  assert.equal(w.notices[0].title, 'Share a tab in Chrome');
  assert.equal(w.notices[0].body, 'Fix the login');
  assert.equal(needsOpen(w.live, 'a'), true);
  const view = w.tabs.shares.views('a', 'chrome')[0];
  assert.deepEqual([view.signin.share, view.signin.credential, view.signin.reason], [true, false, 'I need the draft you have open']);
  assert.equal(w.note().text, 'Asked you to share a tab');
  // the page lists web pages only, never itself
  const state: any = await w.shares.page({ type: 'shareState' }, w.speaker());
  assert.deepEqual(state.tabs.map((x: any) => x.title).sort(), ['Private mail', 'Quarterly draft']);
  assert.equal(state.reason, 'I need the draft you have open');
  // the click
  await w.shares.page({ type: 'shareAnswer', tabId: draft.id }, w.speaker());
  const done = await res;
  assert.equal(done.ok, true);
  assert.match(done.content[0].text, new RegExp(`The user shared Chrome tab ${draft.id}: "Quarterly draft" \\(example.org\\)`));
  assert.deepEqual(w.ids('a'), [draft.id]);
  assert.equal(w.sessions.owner.get(draft.id), 'a');
  // everything the request raised is gone
  await until(() => !pages(w).length);
  assert.deepEqual([w.tabs.shares.chats(), w.tabs.shares.views('a', 'chrome'), needsOpen(w.live, 'a')], [[], [], false]);
  assert.equal(w.note().text, 'You shared Quarterly draft');
  assert.equal(w.shares.requests.size, 0);
  await until(() => w.shares.grants.size === 0);
  assert.equal(w.sessions.admissions.grants.size, 0, 'the grant ended with the request');
});

test('CM-Z61: only the click of the page this extension opened for the request answers it', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft');
  const [res] = await asked(w);
  const r = pageOf(w);
  const good = w.speaker();
  await w.shares.page({ type: 'shareState' }, good);
  const attempts: [string, any][] = [
    ['a page opened by hand', { ...good, url: `chrome-extension://x/share.html` }],
    ['a wrong nonce', { ...good, url: good.url.replace(r.nonce, 'f'.repeat(36)) }],
    ['another request id', { ...good, url: good.url.replace(r.request, 'share-other') }],
    ['another page of the extension', { ...good, url: good.url.replace('/share.html', '/options.html') }],
    ['a second tab with the same address', { ...good, tab: { id: draft.id } }],
    ['a frame inside the page', { ...good, frameId: 3 }],
    ['no sender', undefined],
  ];
  for (const [what, sender] of attempts) {
    await assert.rejects(
      () => w.shares.page({ type: 'shareAnswer', tabId: draft.id }, sender),
      () => true,
      what,
    );
  }
  assert.equal(w.sessions.admissions.grants.size, 0, 'none of them minted a grant');
  assert.equal(w.tabs.shares.waiting('a').length, 1, 'the request still waits for the user');
  // a script cannot answer with something that is not a tab, and one tab twice is one grant
  for (const bad of [-1, 1.5, '5', null, Number.NaN])
    await assert.rejects(() => w.shares.page({ type: 'shareAnswer', tabId: bad }, good), /Pick a tab/);
  await assert.rejects(() => w.shares.page({ type: 'nonsense' }, good), /Unknown request/);
  await w.shares.page({ type: 'shareAnswer', tabId: draft.id }, good);
  assert.equal((await res).ok, true);
  // after the request ended the same page speaks for nothing
  await assert.rejects(() => w.shares.page({ type: 'shareAnswer', tabId: draft.id }, good), /over/);
  await assert.rejects(() => w.shares.page({ type: 'shareState' }, good), /over/);
});

test('CM-Z61: a tab Chrome does not call a web page, one that is gone, and the chat’s own tab are never granted', async (t) => {
  const w = await setup(t);
  const settings = w.tab('s', { url: 'chrome://settings/' });
  const gone = w.tab('gone');
  w.chrome.tabsById.delete(gone.id);
  const [res] = await asked(w);
  for (const bad of [settings.id, gone.id]) {
    await assert.rejects(() => w.shares.page({ type: 'shareAnswer', tabId: bad }, w.speaker()));
    assert.equal(w.sessions.admissions.grants.size, 0);
  }
  // the page is still there for another pick, and the request still waits
  assert.equal(pages(w).length, 1);
  const good = w.tab('good');
  await pick(w, good);
  assert.equal((await res).ok, true);
  const mine = w.tab('mine');
  await w.link.send('session.adopt', [await w.sessions.admissions.offer(mine.id, Date.now(), 'a')]);
  const [again] = await asked(w);
  const state: any = await w.shares.page({ type: 'shareState' }, w.speaker());
  assert.equal(
    state.tabs.some((x: any) => x.id === mine.id || x.id === good.id),
    false,
    'the chat’s own tabs are not offered',
  );
  await assert.rejects(() => w.shares.page({ type: 'shareAnswer', tabId: mine.id }, w.speaker()), /already has that tab/);
  await w.shares.page({ type: 'shareDecline' }, w.speaker());
  await again;
});

test('CM-Z62: declining, closing the page, or Stop tells the agent, and what main hears never names another tab', async (t) => {
  const w = await setup(t);
  w.tab('private', { title: 'Bank statement', url: 'https://bank.example/accounts?id=9' });
  const heard: any[] = [];
  w.link.on('share', (e: any) => heard.push(e));
  const ends: [string, (x: any) => unknown, RegExp, string][] = [
    ['declined', () => w.shares.page({ type: 'shareDecline' }, w.speaker()), /didn't share a tab/, "You didn't share a tab"],
    [
      'closed',
      // the user closes the page: Chrome says so to the worker (background.mjs)
      () => {
        const id = pageOf(w).pageTabId;
        w.chrome.tabsById.delete(id);
        w.shares.pageClosed(id);
      },
      /didn't share a tab/,
      "You didn't share a tab",
    ],
  ];
  for (const [what, end, text, line] of ends) {
    const [res] = await asked(w);
    await end(w);
    const done = await res;
    assert.equal(done.ok, true, what);
    assert.match(done.content[0].text, text, what);
    await until(() => !pages(w).length && !w.tabs.shares.chats().length);
    assert.deepEqual([needsOpen(w.live, 'a'), w.note().text], [false, line], what);
  }
  // nothing but the request's own words crossed to main
  assert.deepEqual(
    heard.map((e) => Object.keys(e).sort()),
    [
      ['how', 'kind', 'request'],
      ['how', 'kind', 'request'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(heard), /Bank|bank\.example/);
  // Stop
  const ctl = new AbortController();
  const stopped = w.registry.invoke('a', 'thread', 'chrome_request_tab', { reason: 'x' }, { signal: ctl.signal });
  await until(() => w.tabs.shares.waiting('a').length);
  ctl.abort();
  await stopped;
  await until(() => !pages(w).length && !w.tabs.shares.chats().length);
  assert.equal(needsOpen(w.live, 'a'), false);
});

test('CM-Z62: a switch, a deleted chat, the turn’s end and a released chat end the request as a sign-in hold ends', async (t) => {
  const ends: [string, (w: any) => unknown][] = [
    ['stop', (w) => w.controller.onStopped('a')],
    ['switch', (w) => w.controller.state.publish({ chatId: 'a', patch: { pendingSwitch: { to: 'codex' } } })],
    ['delete', (w) => w.chatDeletion.onDeleted({ chatId: 'a' })],
    ['release', (w) => w.tabs.release('a')],
    ['turn end', (w) => w.tabs.turnEnded?.('a')],
  ];
  for (const [what, end] of ends) {
    const w = await setup(t);
    const [res] = await asked(w);
    await end(w);
    const done = await res;
    assert.equal(done.ok, true, what);
    await waitFor(() => !pages(w).length && !w.tabs.shares.chats().length, `the request to end by ${what}`, { timeoutMs: 3000 });
    assert.deepEqual([needsOpen(w.live, 'a'), w.tabs.shares.views('a', 'chrome')], [false, []], what);
    assert.deepEqual([w.shares.requests.size, w.note().text], [0, 'Tab request ended'], what);
  }
});

test('CM-Z62: Chrome closing ends the request after a wait, the extension restarting mid-request does not', async (t) => {
  const w = await setup(t);
  w.tabs.shares.lostMs = 60;
  const [res] = await asked(w);
  // MoPilot's connection to the extension drops and does not come back: the request ends, the strip and notice with it
  w.link.ws.close();
  const lost = await res;
  assert.equal(lost.ok, true);
  assert.match(lost.content[0].text, /ended before the user answered/);
  assert.deepEqual([needsOpen(w.live, 'a'), w.tabs.shares.chats()], [false, []]);
  // the worker restarts (its page is gone with it), and comes back in time: a new page opens for the same request
  const w2 = await setup(t);
  w2.tabs.shares.lostMs = 2000;
  const [again] = await asked(w2);
  const first = pageOf(w2).request;
  assert.equal(w2.tabs.shares.coming('a'), false, 'its page is open');
  await w2.shares.peerGone();
  assert.equal(pages(w2).length, 0, 'the old page closed with the worker');
  w2.link.ws.close();
  assert.equal(w2.tabs.shares.coming('a'), true, 'a page opens by itself once the extension is back');
  await w2.restart();
  // the extension's own connection is back; its turn waits here, so nothing asks for the chat's
  w2.relay.emit('peer', w2.relay.peer);
  await until(() => w2.shares.requests.size === 1);
  assert.equal(pageOf(w2).request, first);
  assert.equal(pages(w2).length, 1);
  await w2.shares.page({ type: 'shareDecline' }, w2.speaker());
  assert.equal((await again).ok, true);
  assert.equal(needsOpen(w2.live, 'a'), false);
});

test('CM-Z62: a worker that starts closes the share pages an earlier run left, and a closed page ends its request', async (t) => {
  const w = await setup(t);
  const stale = w.chrome.addTab({ url: `chrome-extension://${w.chrome.runtime.id}/share.html?r=x&n=y` });
  w.tab('keep');
  await w.shares.cleanup();
  assert.equal(w.chrome.tabsById.has(stale.id), false);
  assert.equal(w.chrome.tabsById.size, 1);
});

test('CM-Z63: one request per chat at a time, "Open tab" brings the page forward, and the phone’s waiting list names it', async (t) => {
  const w = await setup(t);
  const [res] = await asked(w);
  const second = await w.call();
  assert.deepEqual([second.ok, second.error.code], [false, 'busy']);
  assert.equal(w.tabs.shares.waiting('a').length, 1);
  assert.equal(await w.tabs.showHeld('a', w.tabs.shares.views('a', 'chrome')[0].tabId), true);
  assert.ok(w.chrome.log.some((l: any[]) => l[0] === 'tabs.update' && l[1] === pageOf(w).pageTabId));
  assert.equal(await new TabRequests({ host: w.tabs, relay: w.relay }).show('a'), false, 'none open: nothing to show');
  await w.shares.page({ type: 'shareDecline' }, w.speaker());
  await res;
  assert.equal(await w.tabs.shares.show('a'), false);
});

test('CM-Z62: a request that ends while the extension opens its page shows nothing: no chat line, no notice, no strip', async (t) => {
  for (const how of ['stop', 'delete']) {
    const w = await setup(t);
    // the extension answers share.ask late: the page is opening when the request ends
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    const real = w.shares.handle.bind(w.shares);
    w.shares.handle = (m: any, reply: any) => real(m, (r: any) => void gate.then(() => reply(r)));
    const res = w.call();
    await until(() => w.shares.requests.size === 1 && pageOf(w).pageTabId != null);
    if (how === 'stop') w.controller.onStopped('a');
    else w.chatDeletion.onDeleted({ chatId: 'a' });
    open();
    const done = await res;
    assert.equal(done.ok, true, how);
    assert.match(done.content[0].text, /ended before the user answered/, how);
    await until(() => !pages(w).length && !w.tabs.shares.chats().length);
    assert.deepEqual([w.records.get('a').meta.notes ?? [], w.notices], [[], []], `${how}: nothing was written or raised`);
    assert.deepEqual([needsOpen(w.live, 'a'), w.tabs.shares.views('a', 'chrome')], [false, []], how);
  }
});

test('CM-Z62: an end that comes while the link is found ends the call before Chrome is asked', async (t) => {
  const w = await setup(t);
  const asks: string[] = [];
  const real = w.shares.handle.bind(w.shares);
  w.shares.handle = (m: any, reply: any) => (asks.push(m.method), real(m, reply));
  // the link is looked up and the end arrives before the wait began
  const find = w.relay.link.bind(w.relay);
  w.relay.link = (chat: string) => {
    w.tabs.shares.end('a', 'stop');
    return find(chat);
  };
  const done = await w.call();
  w.relay.link = find;
  assert.match(done.content[0].text, /ended before the user answered/);
  assert.equal(asks.includes('share.ask'), false, 'Chrome was never asked');
  assert.deepEqual([w.records.get('a').meta.notes ?? [], w.notices], [[], []]);
});

test('CM-Z63: the extension registers a request before it looks for its window: a second ask, and an end, in between are seen', async (t) => {
  const w = await setup(t);
  // the window lookup is slow: the chat has no tab, so the window last used is asked for
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => (open = r));
  const getLastFocused = w.chrome.windows.getLastFocused;
  w.chrome.windows.getLastFocused = async (...a: any[]) => (await gate, getLastFocused(...a));
  const res = w.call();
  await until(() => w.shares.requests.size === 1);
  const id = [...w.shares.requests.keys()][0];
  // a second ask for the chat is refused, and the end finds the request
  const replies: any[] = [];
  await w.shares.handle({ chat: 'a', id: 7, method: 'share.ask', params: [{ request: 'other' }] }, (r: any) => replies.push(r));
  assert.match(replies[0].error.message, /already has a request open/);
  await w.tabs.shares.end('a', 'stop');
  // (its end waits for the page that is still being opened, so it is not awaited before the window lookup is let go)
  const ended = w.shares.handle({ chat: 'a', id: 8, method: 'share.end', params: [{ request: id }] }, () => undefined);
  open();
  await ended;
  const done = await res;
  assert.equal(done.ok, true);
  await until(() => w.shares.requests.size === 0);
  assert.equal(pages(w).length, 0, 'no page was left that nobody closes');
  assert.equal(
    w.chrome.log.some((l: any[]) => l[0] === 'tabs.create'),
    false,
    'and none was opened for a request that had ended',
  );
});

test('CM-Z63: the call does not wait for ever: after its limit it answers, closes the page and says the user did not answer in time', async (t) => {
  const w = await setup(t);
  w.tabs.shares.waitMs = 40;
  const done = await w.call();
  assert.equal(done.ok, true);
  assert.match(done.content[0].text, /didn't answer in time/);
  await until(() => !pages(w).length && !w.tabs.shares.chats().length);
  assert.equal(w.note().text, 'Tab request ended');
  assert.equal(needsOpen(w.live, 'a'), false);
  // the default sits under Codex's 15 minute tool limit (codexThreadContracts.cjs), which a permission card's wait runs under too
  const { TAKEOVER_WAIT_MS } = require('../electron/capabilities/tools/takeoverWait.cjs');
  assert.ok(new TabRequests({ host: w.tabs, relay: w.relay }).waitMs < 15 * 60_000);
  assert.equal(new TabRequests({ host: w.tabs, relay: w.relay }).waitMs, TAKEOVER_WAIT_MS);
});
