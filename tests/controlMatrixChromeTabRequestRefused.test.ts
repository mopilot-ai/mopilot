// The control matrix (docs/control-plane/matrix.md), stream Z: a chrome_request_tab request when something says no: an extension that can't ask, a Chrome that opens no page, a tab another chat works in, a tab that changes as it joins, a page the user closed first, and messages that make no sense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asked, pageOf, pages, pick, setup, until } from './support/chrome-tab-request-kit.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/'];

/** Something the test lets go of when it is ready. */
function gate() {
  let open: () => void = () => undefined;
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open: () => open() };
}
/** One message from MoPilot straight to the extension, and its answer. */
const say = async (w: any, method: string, params?: any[], chat = 'a') => {
  const replies: any[] = [];
  await w.shares.handle({ chat, id: 1, method, params }, (r: any) => replies.push(r));
  return replies[0].error?.message ?? replies[0].result;
};
const decline = (w: any) => w.shares.page({ type: 'shareDecline' }, w.speaker());

test('CM-Z60: an extension that cannot ask is never waited for, and a request says why it wants a tab', async (t) => {
  const old = await setup(t, { capabilities: ['panel-tab-admission-v1'] });
  const connected: string[] = [];
  const connect = old.relay.connect;
  old.relay.connect = (chat: string) => (connected.push(chat), connect.call(old.relay, chat));
  // the tool is not offered here; a call that was already on its way when the extension changed comes to this
  await assert.rejects(old.tabs.shares.ask('b', 'the draft', {}), /can't ask for a tab yet\. Ask the user in chat to share it\./);
  assert.deepEqual(connected, [], 'asking for the connection may start Chrome, so nothing does');
  const w = await setup(t);
  for (const reason of ['  ', 5]) assert.deepEqual((await w.call({ reason })).error.code, 'bad_args', JSON.stringify(reason));
  // a tab id that is not the chat's names the way to get one, where there is one
  const wrong = async (x: any) => (await x.registry.invoke('a', 'thread', 'chrome_get_page_text', { tabId: 9 }, {})).error.message;
  assert.match(await wrong(w), /No tab 9 in this chat's tab group\..*Or call request_tab to ask the user to share one\.$/);
  assert.doesNotMatch(await wrong(old), /request_tab/);
});

test('CM-Z60: a Chrome that opens no page ends the call with its reason and leaves nothing; one with no window known still opens it', async (t) => {
  const w = await setup(t);
  w.chrome.fail['tabs.create'] = new Error('Tabs cannot be edited right now.');
  const failed = await w.call();
  assert.deepEqual([failed.ok, failed.error.message], [false, "Chrome couldn't show the request: Tabs cannot be edited right now."]);
  assert.deepEqual([w.tabs.shares.chats(), w.shares.requests.size, w.records.get('a').meta.notes, w.notices], [[], 0, undefined, []]);
  // the chat's own tab closed a moment ago, and Chrome names no window: the page opens where Chrome puts it
  delete w.chrome.fail['tabs.create'];
  const mine = w.tab('mine');
  await w.link.send('session.adopt', [await w.sessions.admissions.offer(mine.id, Date.now(), 'a')]);
  w.chrome.tabsById.delete(mine.id);
  w.chrome.fail['windows.getLastFocused'] = new Error('No last-focused window');
  const [res] = await asked(w);
  assert.equal('windowId' in w.chrome.log.filter((l: any[]) => l[0] === 'tabs.create').at(-1)[1], false);
  // "Open tab" on the strip: Chrome refuses, then does it
  w.chrome.fail['tabs.update'] = new Error('Tabs cannot be edited right now.');
  assert.equal(await w.tabs.shares.show('a'), false);
  delete w.chrome.fail['tabs.update'];
  assert.equal(await w.tabs.shares.show('a'), true);
  await decline(w);
  await res;
});

test('CM-Z60: the page lists web pages of a site, the window it is in first, with a name and an icon for each, and no more than it can show', async (t) => {
  const w = await setup(t);
  w.tab('other window', { windowId: 7 });
  w.tab('no name', { title: '', url: 'https://nameless.example/x', favIconUrl: 'https://nameless.example/i.png' });
  w.tab('no site', { url: 'https://' });
  w.tab('theme icon', { favIconUrl: 'chrome://theme/IDR_EXTENSIONS_FAVICON' });
  const [res] = await asked(w);
  const list = async (): Promise<any[]> => (await w.shares.page({ type: 'shareState' }, w.speaker())).tabs;
  assert.deepEqual(
    (await list()).map((x) => [x.title, x.site, x.icon]),
    [
      ['nameless.example', 'nameless.example', 'https://nameless.example/i.png'],
      ['theme icon', 'example.org', ''],
      ['other window', 'example.org', ''],
    ],
  );
  for (let i = 0; i < 205; i++) w.tab(`page ${i}`);
  assert.equal((await list()).length, 200);
  // a tab without a name is told by its site
  const nameless = [...w.chrome.tabsById.values()].find((x: any) => x.title === '');
  await w.shares.page({ type: 'shareAnswer', tabId: nameless.id }, w.speaker());
  assert.match((await res).content[0].text, /shared Chrome tab \d+: "nameless\.example" \(nameless\.example\)\./);
});

test('CM-Z61: a tab another chat is working in is refused on the page, where the user can pick again; an idle chat’s tab moves', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft');
  const other = await w.relay.connect('b');
  await other.send('session.adopt', [await w.sessions.admissions.offer(draft.id, Date.now(), 'b')]);
  // the chat's turn, as MoPilot tells the extension (chromeRelay.cjs turnStatus)
  const status = (s: string) => w.sessions.handle({ chat: 'b', method: 'session.status', params: [{ status: s }] }, () => undefined);
  await status('running');
  const [res] = await asked(w);
  await assert.rejects(pick(w, draft), /^Error: Another chat is working in that tab\. Stop it, or pick another\.$/);
  assert.deepEqual([pages(w).length, w.sessions.admissions.grants.size, w.ids('b')], [1, 0, [draft.id]]);
  await status('done');
  await pick(w, draft);
  assert.match((await res).content[0].text, /The user shared Chrome tab/);
  assert.deepEqual([w.ids('a'), w.ids('b')], [[draft.id], []]);
});

test('CM-Z61: a tab that changes, or closes, as it joins the chat is not said to be shared', async (t) => {
  const told = "That tab changed while it was being shared, so you don't have it. Ask again if you still need it.";
  // Chrome's news of the tab comes between the click and the hand-over, or between the hand-over and its answer
  const changes: [string, (w: any, tab: any) => void, (w: any, tab: any) => void][] = [
    ['it went to another page', (w, tab) => (w.chrome.tabsById.get(tab.id).url = 'https://example.org/next'), () => undefined],
    ['it closed', () => undefined, (w, tab) => (w.chrome.tabsById.delete(tab.id), w.sessions.onTabRemoved(tab.id))],
  ];
  for (const [what, before, after] of changes) {
    const w = await setup(t);
    const draft = w.tab('draft');
    const [res] = await asked(w);
    const handle = w.sessions.handle.bind(w.sessions);
    w.sessions.handle = (m: any, reply: any, ...rest: any[]) => {
      if (m.method !== 'session.adopt') return handle(m, reply, ...rest);
      before(w, draft);
      return handle(m, (r: any) => (after(w, draft), reply(r)), ...rest);
    };
    await pick(w, draft);
    const done = await res;
    assert.deepEqual([done.ok, done.error?.message], [false, told], what);
    assert.deepEqual([w.ids('a'), w.note().text], [[], 'Tab request ended'], what);
    await until(() => !w.tabs.shares.chats().length && w.sessions.admissions.grants.size === 0);
  }
});

test('CM-Z61: one pick at a time; a page the user closes while the pick is checked ends the request when the pick fails', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft');
  const [res] = await asked(w);
  const page = pageOf(w).pageTabId;
  const speaker = w.speaker();
  const chrome = gate();
  const get = w.chrome.tabs.get;
  w.chrome.tabs.get = async (id: number) => (id === draft.id && (await chrome.shut), get(id));
  const first = assert.rejects(pick(w, draft), /moved to another site/);
  await until(() => pageOf(w)?.state === 'answering');
  await assert.rejects(w.shares.page({ type: 'shareAnswer', tabId: draft.id }, speaker), /being answered/);
  // the user closes the page: nothing is there to bring forward, and the pick still decides
  w.chrome.tabsById.delete(page);
  w.shares.pageClosed(page);
  assert.equal(await w.tabs.shares.show('a'), false);
  assert.equal(w.tabs.shares.waiting('a').length, 1);
  w.chrome.tabsById.get(draft.id).url = 'https://bank.example/';
  chrome.open();
  await first;
  assert.match((await res).content[0].text, /didn't share a tab/);
  assert.deepEqual([w.ids('a'), w.sessions.admissions.grants.size], [[], 0]);
});

test('CM-Z62: Not now pressed twice is one no, and a page the user closed first is no error', async (t) => {
  const w = await setup(t);
  const [res] = await asked(w);
  await Promise.all([decline(w), decline(w)]);
  assert.match((await res).content[0].text, /didn't share a tab/);
  assert.equal(w.messages.filter((m: any) => m.method === 'share.closed').length, 1);
  const [again] = await asked(w);
  w.chrome.fail['tabs.remove'] = new Error('No tab with id: 7.');
  w.controller.onStopped('a');
  assert.match((await again).content[0].text, /ended before the user answered/);
  await until(() => w.shares.requests.size === 0);
});

test('CM-Z62: a late word about an earlier request of the chat does not end the one that is open', async (t) => {
  const w = await setup(t);
  const [first] = await asked(w);
  const earlier = [...w.shares.requests.values()][0].request;
  await decline(w);
  await first;
  const [res] = await asked(w);
  assert.notEqual([...w.shares.requests.values()][0].request, earlier);
  for (const kind of ['answered', 'closed']) w.link.emit('share', { kind, request: earlier, how: 'declined', id: 1, grant: 'g' });
  assert.equal(w.tabs.shares.waiting('a').length, 1);
  const draft = w.tab('draft');
  await pick(w, draft);
  assert.match((await res).content[0].text, /The user shared Chrome tab/);
});

test('CM-Z62: another chat’s connection that comes back is not this chat’s, and an older extension’s cannot ask', async (t) => {
  const w = await setup(t);
  w.tabs.shares.lostMs = 2000;
  const [res] = await asked(w);
  w.link.ws.close();
  await w.shares.peerGone();
  const other = await w.relay.connect('b');
  other.can = () => false;
  w.relay.emit('connected', 'a', other);
  assert.equal(w.shares.requests.size, 0, 'no page opened for either');
  w.relay.emit('peer', w.relay.peer);
  await until(() => w.shares.requests.size === 1 && pageOf(w).pageTabId != null);
  await decline(w);
  assert.match((await res).content[0].text, /didn't share a tab/);
});

test('CM-Z62: a Stop while the chat’s connection is looked up ends the call; Chrome is never asked', async (t) => {
  const w = await setup(t);
  const stop = new AbortController();
  const find = w.relay.link.bind(w.relay);
  w.relay.link = (chat: string) => (stop.abort(), find(chat));
  assert.match(await w.tabs.shares.ask('a', 'the draft', { signal: stop.signal }), /ended before the user answered/);
  assert.deepEqual([w.tabs.shares.chats(), w.shares.requests.size, pages(w).length], [[], 0, 0]);
});

test('CM-Z63: a message that names no request, no session or no command is refused, and a request without words still has a page', async (t) => {
  const w = await setup(t);
  for (const params of [undefined, [{ request: 5 }], [{ request: 'r'.repeat(65) }]])
    assert.equal(await say(w, 'share.ask', params), 'This request has no id.');
  assert.match(await say(w, 'share.ask', [{ request: 'r1' }], 'nobody'), /no session in Chrome/);
  assert.equal(await say(w, 'share.show', [{ request: 'r1' }]), 'This request is over.');
  assert.deepEqual(await say(w, 'share.ask', [{ request: 'r1' }]), { shown: true });
  assert.match(await say(w, 'share.wait', [{ request: 'r1' }]), /share\.wait is not a request command/);
  const state: any = await w.shares.page({ type: 'shareState' }, w.speaker());
  assert.deepEqual([state.title, state.reason], ['this chat', '']);
  // MoPilot goes before it used the grant: the grant goes too
  await pick(w, w.tab('draft'));
  assert.deepEqual([w.shares.grants.size, w.sessions.admissions.grants.size], [1, 1]);
  await w.shares.peerGone();
  assert.deepEqual([w.shares.grants.size, w.sessions.admissions.grants.size], [0, 0]);
});

test('CM-Z62: a worker that cannot read or close the pages an earlier run left starts all the same', async (t) => {
  const w = await setup(t);
  w.chrome.addTab({ url: `chrome-extension://${w.chrome.runtime.id}/share.html?r=x&n=y` });
  w.chrome.fail['tabs.remove'] = new Error('Tabs cannot be edited right now.');
  await w.shares.cleanup();
  w.chrome.fail['tabs.query'] = new Error('Chrome is shutting down.');
  await w.shares.cleanup();
  assert.equal(pages(w).length, 1);
});
