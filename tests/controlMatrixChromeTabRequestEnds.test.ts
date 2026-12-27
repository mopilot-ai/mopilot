// The control matrix (docs/control-plane/matrix.md), stream Z: how a chrome_request_tab request ends while the user has its page: a tab that changed site, an end in the middle of the answer, words in the chat instead, an archived chat, a connection that drops. The pieces are controlMatrixChromeTabRequest.test.ts's; the last test runs the extension's real client over a real socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { asked, pages, pick, setup, speakerOf, until } from './support/chrome-tab-request-kit.ts';
import { extensionWorld } from './support/chrome-extension-kit.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/', 'electron/session/'];

const require = createRequire(import.meta.url);
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');
const { needsOpen } = require('../electron/session/needsYou.cjs');

/** Something the test lets go of when it is ready. */
function gate() {
  let open: () => void = () => undefined;
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open: () => open() };
}
/** Nothing of a request is left on the Mac: no page, strip entry or notice. */
async function gone(w: any, what = 'the end') {
  await until(() => !pages(w).length && !w.tabs.shares.chats().length);
  assert.deepEqual([needsOpen(w.live, 'a'), w.tabs.shares.views('a', 'chrome'), w.sessions.admissions.grants.size], [false, [], 0], what);
}

test('CM-Z61: a tab that went to another site after the page listed it is not shared: the page stays, and the next pick shares what it lists then', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft');
  const [res] = await asked(w);
  const state = (): Promise<any> => w.shares.page({ type: 'shareState' }, w.speaker());
  const answer = () => w.shares.page({ type: 'shareAnswer', tabId: draft.id }, w.speaker());
  await assert.rejects(answer, /moved to another site/, 'a tab the page never listed is nothing the user agreed to');
  await state();
  w.chrome.tabsById.get(draft.id).url = 'https://bank.example/accounts';
  await assert.rejects(answer, /^Error: That tab moved to another site\. Pick again\.$/);
  assert.equal(w.sessions.admissions.grants.size, 0, 'the grant made for the check went with it');
  assert.deepEqual([pages(w).length, w.tabs.shares.waiting('a').length, w.ids('a')], [1, 1, []]);
  // another page of the listed site is no more than what the user agreed to: the agent can open it itself in the tab
  assert.equal((await state()).tabs.find((x: any) => x.id === draft.id).site, 'bank.example');
  w.chrome.tabsById.get(draft.id).url = 'https://bank.example/accounts?page=2';
  await answer();
  assert.match((await res).content[0].text, /The user shared Chrome tab \d+: .*\(bank\.example\)/);
});

test('CM-Z61: a request that ends while Chrome is asked about the picked tab shares nothing and leaves no grant', async (t) => {
  const ends: [string, (w: any) => unknown, RegExp][] = [
    ['Stop', (w) => w.controller.onStopped('a'), /ended before the user answered/],
    ['Not now', (w) => w.shares.page({ type: 'shareDecline' }, w.speaker()), /didn't share a tab/],
  ];
  for (const [what, end, told] of ends) {
    const w = await setup(t);
    const draft = w.tab('draft');
    const [res] = await asked(w);
    const chrome = gate();
    const get = w.chrome.tabs.get;
    w.chrome.tabs.get = async (id: number) => (id === draft.id && (await chrome.shut), get(id));
    const clicked = assert.rejects(pick(w, draft), /This request is over/, what);
    await until(() => [...w.shares.requests.values()][0]?.state === 'answering');
    await end(w);
    await until(() => w.shares.requests.size === 0);
    chrome.open();
    await clicked;
    assert.match((await res).content[0].text, told, what);
    assert.deepEqual(w.ids('a'), [], what);
    await gone(w, what);
  }
});

test('CM-Z62: a Stop that comes after the click takes nothing back: the chat has the tab, and its line says so', async (t) => {
  const w = await setup(t);
  const draft = w.tab('draft', { title: 'Quarterly draft' });
  const [res] = await asked(w);
  const adoption = gate();
  const handle = w.sessions.handle.bind(w.sessions);
  w.sessions.handle = async (m: any, ...rest: any[]) => (m.method === 'session.adopt' && (await adoption.shut), handle(m, ...rest));
  await pick(w, draft);
  w.controller.onStopped('a');
  adoption.open();
  assert.match((await res).content[0].text, /The user shared Chrome tab/);
  assert.deepEqual([w.ids('a'), w.note().text], [[draft.id], 'You shared Quarterly draft']);
  await gone(w);
});

test('CM-Z62: what the user types instead ends the request at once, steered into the turn or queued behind it; an agent’s message does not', async (t) => {
  const item = (human: boolean) => ({ text: 'use the public page', attachments: [], opts: human ? { human: true } : {} });
  const says: [string, (w: any, human: boolean) => unknown][] = [
    // the message is on its way into the running turn
    ['steered', (w, human) => w.controller.beforeDispatch({ chatId: 'a', item: item(human) })],
    // it waits in the chat's queue until the turn ends, and the turn waits for this call
    ['queued', (w, human) => w.controller.send('a', item(human), null)],
  ];
  for (const [what, say] of says) {
    const w = await setup(t);
    w.controller.state.patch('a', { turn: 'running' });
    const [res] = await asked(w);
    await say(w, false);
    assert.equal(w.tabs.shares.waiting('a').length, 1, `${what}: another agent's message is no answer`);
    await say(w, true);
    const done = await res;
    assert.equal(done.ok, true, what);
    assert.match(done.content[0].text, /The user answered in chat instead of sharing a tab\./, what);
    assert.equal(w.note().text, 'Tab request ended', what);
    await gone(w, what);
  }
});

test('CM-Z62: a message the user queued before the request is no answer to it: the page opens, and the next words end it', async (t) => {
  const w = await setup(t);
  const words = (text: string) => w.controller.send('a', { text, attachments: [], opts: { human: true } }, null);
  w.controller.state.patch('a', { turn: 'running' });
  await words('then write the summary');
  const [res] = await asked(w);
  assert.equal(w.controller.state.get('a').queue.length, 1, 'it waits for the turn to end, as behind a permission card');
  await words('use the public page');
  assert.match((await res).content[0].text, /The user answered in chat instead of sharing a tab\./);
  await gone(w);
});

test('CM-Z62: a tab the user takes for another address is theirs: the request ends, and nothing closes their page', async (t) => {
  const theirs = 'https://mail.example/inbox';
  const ways: [string, object, (w: any, page: any) => unknown, RegExp][] = [
    ['Chrome says the tab moved', { url: theirs }, (w, page) => w.shares.pageMoved(page.id, theirs), /didn't share a tab/],
    ['a Stop before Chrome says so', { url: theirs }, (w) => w.controller.onStopped('a'), /ended before the user answered/],
    ['a Stop while their page loads', { pendingUrl: theirs }, (w) => w.controller.onStopped('a'), /ended before the user answered/],
  ];
  for (const [what, shows, end, told] of ways) {
    const w = await setup(t);
    const [res] = await asked(w);
    const page = pages(w)[0] as any;
    // its own address (it loads, or the user reloads it) and what other tabs do end nothing
    w.shares.pageMoved(page.id, page.url);
    w.shares.pageMoved(w.tab('other').id, theirs);
    assert.equal(w.tabs.shares.waiting('a').length, 1, what);
    Object.assign(page, shows);
    end(w, page);
    assert.match((await res).content[0].text, told, what);
    await until(() => !w.shares.requests.size && !w.tabs.shares.chats().length);
    assert.equal(w.chrome.tabsById.get(page.id), page, `${what}: their page is still open`);
    // nor does a worker that starts later take it for a page an earlier run left
    await w.shares.cleanup();
    assert.equal(w.chrome.tabsById.get(page.id), page, what);
  }
});

test('CM-Z61: a share page the user drags into the chat’s group is not the chat’s tab, so its agent cannot press it', async (t) => {
  const w = await setup(t);
  const [first, second, dragged] = ['first', 'second', 'dragged'].map((name) => w.tab(name));
  const [one] = await asked(w);
  await pick(w, first);
  await one;
  // the chat has a group now: a web page the user drags into it is the chat's, the request's page is not
  const { groupId } = w.sessions.chats.get('a');
  const [two] = await asked(w);
  const page = pages(w)[0] as any;
  w.move(page.id, groupId);
  w.move(dragged.id, groupId);
  const opening = w.chrome.addTab({ url: '', pendingUrl: page.url });
  w.move(opening.id, groupId);
  assert.deepEqual([w.sessions.owner.has(page.id), w.sessions.owner.has(opening.id)], [false, false]);
  assert.deepEqual(w.ids('a'), [first.id, dragged.id], 'the agent has no tab with the page');
  // it is still the request's page, for the user to answer in
  await pick(w, second);
  assert.match((await two).content[0].text, new RegExp(`The user shared Chrome tab ${second.id}:`));
  await gone(w);
});

test('CM-Z62: archiving a chat whose turn waits for a tab ends the request, so the turn can end', async (t) => {
  const w = await setup(t);
  const [res] = await asked(w);
  w.tabs.busy = () => true;
  w.tabs.release('a');
  assert.match((await res).content[0].text, /ended before the user answered/);
  assert.equal(w.note().text, 'Tab request ended');
  await gone(w);
});

test('CM-Z62: over a real connection, the request comes back with the extension, and MoPilot starts no Chrome that the user quit', async (t) => {
  // a wait for the extension would open its page in Chrome after 10 ms, which starts Chrome
  const a = await extensionWorld({ quick: true, graceMs: 10 });
  const tabs = chromeBrowserTabs({ relay: a.channel, images: { fromBuffer: (b: any) => b } });
  t.after(() => {
    tabs.dispose();
    a.stop();
  });
  const draft = a.chrome.addTab({ url: 'https://example.org/draft', title: 'Draft' });
  const request = () => [...a.shares.requests.values()][0];
  const shown = () => request()?.pageTabId != null && tabs.shares.waiting('a').length === 1;
  const answer = tabs.shares.ask('a', 'the draft you have open', {});
  await until(shown);
  const before = request();
  // the extension's worker went: it connects again by itself, and nothing in MoPilot asks for the chat's connection
  a.sockets.at(-1).sock.destroy();
  await until(() => request() !== before && shown());
  assert.equal(request().request, before.request, 'the same request, on a new page');
  const speaker = speakerOf(a.chrome, request());
  await a.shares.page({ type: 'shareState' }, speaker);
  await a.shares.page({ type: 'shareAnswer', tabId: draft.id }, speaker);
  assert.match(await answer, /The user shared Chrome tab \d+: "Draft" \(example\.org\)/);
  // Chrome quits: the request ends, and Chrome stays quit
  tabs.shares.lostMs = 150;
  const second = tabs.shares.ask('a', 'one more', {});
  await until(shown);
  a.client.dispose();
  assert.match(await second, /ended before the user answered/);
  assert.deepEqual(a.opened, []);
});
