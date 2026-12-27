// "Chrome tab" in the composer, main's side (browser/chromeTabPick.cjs, chromeTabRequest.cjs): the user picks a tab for the message they are writing, on the extension's own page, over real extension and host modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { asked, pageOf, pages, pick, pickWorld as world, until } from './support/chrome-tab-request-kit.ts';
import { waitFor } from './support/waitFor.ts';

export const GUARDS = ['electron/capabilities/browser/', 'electron/chrome-extension/'];

const require = createRequire(import.meta.url);
const { PICKED_MS } = require('../electron/capabilities/browser/chromeTabRequest.cjs');
const { CHAT_IDLE_MS } = require('../electron/capabilities/browser/chromeHost.cjs');
const { ControllerPlans, planInputs } = require('../electron/session/controllerPlan.cjs');
const { needsOpen } = require('../electron/session/needsYou.cjs');
const { ToolError } = require('../electron/capabilities/contract/registry.cjs');

/** What the agent's call answered. */
const said = (r: any): string => r.content?.[0]?.text ?? r.error?.message;

test('CM-Z65: the user picks a tab for their message: the chat has it, and nothing is raised or made the agent’s current tab', async (t) => {
  const w = await world(t);
  const open = w.tab('open');
  const [first] = await w.ask();
  await pick(w, open);
  assert.equal((await first).tab.id, open.id);
  const current = w.tabs.current('a').id;
  const draft = w.tab('draft', { title: 'Quarterly  draft' });
  const [answer] = await w.ask();
  const state: any = await w.shares.page({ type: 'shareState' }, w.speaker());
  assert.deepEqual([state.title, state.reason], ['Fix the login', ''], 'the page names the chat, and gives no reason of an agent');
  assert.deepEqual([w.notices, w.note(), needsOpen(w.live, 'a')], [[], null, false], 'they asked: nothing tells them so');
  assert.deepEqual([w.tabs.shares.views('a', 'chrome'), w.tabs.shares.waiting('a')], [[], []], 'nor the strip and the phone');
  await pick(w, draft);
  const { tab } = await answer;
  const held = w.tabs.list('a').find((x: any) => x.backend.tabId === draft.id);
  assert.deepEqual(tab, {
    id: draft.id,
    hostId: held.id,
    title: 'Quarterly  draft',
    site: 'example.org',
    url: 'https://example.org/draft',
  });
  assert.equal(w.sessions.owner.get(draft.id), 'a');
  assert.equal(w.tabs.current('a').id, current, 'the message names the tab; the agent keeps working where it was');
  await until(() => !pages(w).length && w.shares.grants.size === 0);
  assert.equal(w.sessions.admissions.grants.size, 0);
});

test('CM-Z65: the pick outlives the agent’s turn, Stop and the user’s next message; what takes the chat’s Chrome away ends it', async (t) => {
  const w = await world(t);
  w.tab('draft');
  for (const how of ['switched', 'deleted', 'gone']) {
    const [answer] = await w.ask();
    for (const other of ['ended', 'stopped', 'replied', 'done', 'moved']) assert.equal(w.tabs.shares.end('a', other), false, other);
    assert.equal(pages(w).length, 1);
    assert.equal(w.tabs.endHandoffs('a', how), 1);
    assert.deepEqual(await answer, {}, how);
    await until(() => !pages(w).length);
  }
});

test('CM-Z65: the user picks nothing: they press Not now, close the page or call the pick off', async (t) => {
  const w = await world(t);
  w.tab('draft');
  const [declined] = await w.ask();
  await w.shares.page({ type: 'shareDecline' }, w.speaker());
  assert.deepEqual(await declined, {});
  const [closed] = await w.ask();
  const page = pageOf(w).pageTabId;
  w.chrome.tabsById.delete(page);
  w.shares.pageClosed(page);
  assert.deepEqual(await closed, {});
  const [off] = await w.ask();
  assert.equal(w.picks.cancel('a'), true);
  assert.deepEqual(await off, {});
  await until(() => !pages(w).length);
  assert.equal(w.picks.cancel('a'), false, 'nothing is open any more');
  assert.deepEqual(w.ids('a'), []);
});

test('CM-Z65: one request per chat: a second click brings its page forward, the agent’s too, which only the agent’s own ends close', async (t) => {
  const w = await world(t);
  const draft = w.tab('draft');
  const [mine] = await w.ask();
  assert.deepEqual(await w.picks.pick('a'), { open: true });
  assert.equal(pages(w).length, 1);
  assert.match(
    said(await w.call()),
    /^The user is picking a Chrome tab for their next message\. Carry on without it/,
    'nothing it can wait for',
  );
  await pick(w, draft);
  assert.equal((await mine).tab.id, draft.id);
  w.tab('other');
  const [agents] = await asked(w);
  assert.deepEqual(await w.picks.pick('a'), { open: true });
  assert.equal(w.picks.cancel('a'), false, 'the agent waits on it');
  assert.equal(pages(w).length, 1);
  assert.match(said(await w.call()), /already open in this chat\. Wait for the answer/);
  w.tabs.shares.end('a', 'stopped');
  await agents;
  // the page that should come forward is gone: said, not taken for an answer
  const show = w.tabs.shares.show;
  w.tabs.shares.show = async () => false;
  const [again] = await w.ask();
  assert.deepEqual(await w.picks.pick('a'), { why: 'failed' });
  w.tabs.shares.show = show;
  w.picks.cancel('a');
  await again;
});

test('CM-Z66: why no tab can be picked, and what a chat not started yet gets', async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.picks.pick(null), { later: true });
  w.names.list = ['browser_click'];
  assert.deepEqual(await w.picks.pick(null), { why: 'first' }, 'its agent will have Chrome, and no tool to ask for a tab with');
  w.names.list = ['chrome_navigate'];
  w.tools.on = false;
  w.plan.bu = null;
  assert.deepEqual([await w.picks.pick('a'), await w.picks.pick(null)], [{ why: 'off' }, { why: 'off' }]);
  w.tools.on = true;
  assert.deepEqual(
    [await w.picks.pick('a'), await w.picks.pick(null)],
    [{ why: 'none' }, { why: 'none' }],
    'on, and this chat gets no tools',
  );
  w.plan.bu = 'claude-in-chrome';
  assert.deepEqual([await w.picks.pick('a'), await w.picks.pick(null)], [{ why: 'other' }, { why: 'other' }]);
  w.plan.bu = 'mopilot-chrome';
  w.status.connected = false;
  assert.deepEqual(await w.picks.pick(null), { why: 'closed' }, 'no chat whose connection could start Chrome');
  w.status.paired = false;
  assert.deepEqual([await w.picks.pick(null), await w.picks.pick('a')], [{ why: 'setup' }, { why: 'setup' }]);
  w.live.chromeRelay.kind = 'relay';
  assert.deepEqual(await w.picks.pick('a'), { why: 'off' });
  w.live.chromeRelay = null;
  assert.deepEqual([await w.picks.pick('a'), w.picks.cancel('a')], [{ why: 'off' }, false]);
  const old = await world(t, { capabilities: ['panel-tab-admission-v1'] });
  assert.deepEqual(await old.picks.pick('a'), { why: 'update' });
  // the extension that came back is an older one: known only once the chat's connection is open
  old.status.connected = false;
  assert.deepEqual(await old.picks.pick('a'), { why: 'update' });
});

test('CM-Z66: a paired Chrome that is closed is started by the user’s own click, and never by an agent’s call', async (t) => {
  const w = await world(t);
  const draft = w.tab('draft');
  const { peer, connect } = w.relay;
  let started = 0;
  const quit = () => {
    w.relay.peer = null;
    w.status.connected = false;
    w.relay.links.clear();
  };
  quit();
  w.relay.connect = async (chatId: string) => {
    started++;
    w.relay.peer = peer;
    w.status.connected = true;
    return connect.call(w.relay, chatId);
  };
  await assert.rejects(w.tabs.shares.ask('a', 'I need the draft', {}), /can't ask for a tab yet/);
  assert.equal(started, 0);
  const [answer] = await w.ask();
  assert.equal(started, 1);
  await pick(w, draft);
  assert.equal((await answer).tab.id, draft.id);
  quit();
  w.relay.connect = async () => {
    throw new ToolError("MoPilot's Chrome extension isn't connected.", 'not_connected');
  };
  assert.deepEqual(await w.picks.pick('a'), { why: 'closed' });
  // called off while Chrome was still starting: its page never opens
  let back = (_: unknown) => undefined as void;
  w.relay.connect = async (chatId: string) => {
    await new Promise((r) => (back = r));
    w.relay.peer = peer;
    return connect.call(w.relay, chatId);
  };
  const late = w.picks.pick('a');
  await until(() => w.tabs.shares.chats().length);
  assert.deepEqual(await w.picks.pick('a'), { open: true }, 'nothing failed: its page opens as soon as Chrome is up');
  assert.equal(w.picks.cancel('a'), true);
  assert.deepEqual(await late, {}, 'at once: Chrome is still starting');
  const [again] = [w.picks.pick('a')];
  await until(() => w.tabs.shares.chats().length);
  back(null);
  await until(() => pageOf(w) && pages(w).length);
  assert.equal(pages(w).length, 1, 'only the new request opened a page');
  w.picks.cancel('a');
  assert.deepEqual(await again, {});
});

test('CM-Z65: a tab that changed as it was shared is said to have failed, and the chat does not get it', async (t) => {
  const w = await world(t);
  const draft = w.tab('draft');
  const [answer] = await w.ask();
  await w.shares.page({ type: 'shareState' }, w.speaker());
  const link = w.relay.link('a');
  const { send } = link;
  // the user leaves the page between their click and the hand-over
  link.send = (method: string, params: any) => {
    if (method === 'session.adopt') w.chrome.tabsById.get(draft.id).url = 'https://example.org/elsewhere';
    return send.call(link, method, params);
  };
  await w.shares.page({ type: 'shareAnswer', tabId: draft.id }, w.speaker());
  assert.deepEqual(await answer, { why: 'failed' });
  assert.deepEqual(w.ids('a'), []);
});

test('CM-Z65: a chat keeps a picked tab past its idle wait, for a message still being written, and lets go in the end', async (t) => {
  const w = await world(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const draft = w.tab('draft');
  const answer = w.picks.pick('a');
  await waitFor(() => pages(w).length, 'the page that asks');
  await pick(w, draft);
  await answer;
  // an earlier turn ends: the chat's own idle wait takes over from the pick's
  await w.tabs.turnEnded('a');
  t.mock.timers.tick(CHAT_IDLE_MS);
  assert.deepEqual(w.ids('a'), [draft.id], 'the chat was idle, but the message may still be coming');
  t.mock.timers.tick(PICKED_MS - CHAT_IDLE_MS);
  assert.deepEqual(w.ids('a'), [], 'an hour after the pick it lets go');
});

test('CM-Z65: a tab picked in a chat that runs no turn goes too, an hour after the pick', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const draft = w.tab('draft');
  const answer = w.picks.pick('a');
  await waitFor(() => pages(w).length, 'the page that asks');
  await pick(w, draft);
  assert.equal((await answer).tab.id, draft.id);
  t.mock.timers.tick(PICKED_MS - 1);
  assert.deepEqual(w.ids('a'), [draft.id]);
  t.mock.timers.tick(1);
  assert.deepEqual(w.ids('a'), []);
});

test('CM-Z65: the wait of an idle chat closes no page the user is picking on, and starts when they called it off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  // a turn ended some minutes before the user asked
  await w.tabs.turnEnded('a');
  t.mock.timers.tick(CHAT_IDLE_MS - 1);
  w.tab('draft');
  const answer = w.picks.pick('a');
  await waitFor(() => pages(w).length, 'the page that asks');
  t.mock.timers.tick(1);
  assert.deepEqual([pages(w).length, w.tabs.shares.chats()], [1, ['a']]);
  w.picks.cancel('a');
  assert.deepEqual(await answer, {});
  assert.ok(w.relay.link('a'));
  t.mock.timers.tick(CHAT_IDLE_MS);
  assert.equal(w.relay.link('a'), null, 'no tab came of it');
  // the same in a chat whose connection only this pick opened
  const again = w.picks.pick('a');
  await waitFor(() => pages(w).length, 'the page that asks');
  w.picks.cancel('a');
  await again;
  t.mock.timers.tick(CHAT_IDLE_MS);
  assert.equal(w.relay.link('a'), null);
});

test('CM-Z65: a chat that is archived or deleted keeps no tab for a message that is not coming', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const draft = await w.share('draft');
  // archived while its turn runs: its tabs go as the turn ends
  w.tabs.busy = () => true;
  w.tabs.release('a');
  assert.deepEqual(w.ids('a'), [draft.id]);
  w.tabs.busy = () => false;
  await w.tabs.turnEnded('a');
  t.mock.timers.tick(0);
  assert.deepEqual(w.ids('a'), []);
  const other = await w.share('other');
  w.chatDeletion.onDeleted({ chatId: 'a' });
  t.mock.timers.tick(CHAT_IDLE_MS - 1);
  assert.deepEqual(w.ids('a'), [other.id]);
  t.mock.timers.tick(1);
  assert.deepEqual(w.ids('a'), [], 'after an idle chat’s wait, not an hour');
});

test('CM-Z65: a picked tab waits for the message that names it, whatever goes first; then it is the chat’s like any other', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const idle = async () => {
    await w.tabs.turnEnded('a');
    t.mock.timers.tick(CHAT_IDLE_MS);
  };
  const draft = await w.share('draft');
  // its chip is still in the draft: /compact, a retry or a message from the phone goes first
  assert.equal(await w.send('Go on'), 'Go on');
  await idle();
  assert.deepEqual(w.ids('a'), [draft.id]);
  assert.equal(await w.send(`Read ${draft.chip}`), `Read ${draft.chip}`);
  await idle();
  assert.deepEqual(w.ids('a'), [], 'sent, and its turn is over');
  // one the user closed since waits for nothing
  const closed = await w.share('closed');
  w.chrome.tabsById.delete(closed.id);
  w.sessions.onTabRemoved(closed.id);
  assert.ok(w.relay.link('a'));
  await idle();
  assert.equal(w.relay.link('a'), null);
});

test('CM-Z65: a chip names the chat’s tab as it is when the message goes, and nothing of a tab the chat does not have', async (t) => {
  const w = await world(t);
  const draft = await w.share('draft');
  const [before] = w.tabs.list('a');
  // the extension's worker restarted while the user wrote: the same tab, under a new id here
  await w.shares.peerGone();
  w.link.ws.close();
  await w.restart();
  await w.relay.connect('a');
  const [now] = w.tabs.list('a');
  assert.notEqual(now.id, before.id);
  assert.equal(await w.send(`Read ${draft.chip}`), `Read ${draft.chip.replace(before.id, now.id)}`);
  // it went back to the user since, or the text came from another chat
  w.tabs.release('a');
  const plain = 'Read [draft](mopilot-tab://chrome?url=https%3A%2F%2Fexample.org%2Fdraft)';
  assert.equal(await w.send(`Read ${draft.chip}`), plain);
  assert.equal(await w.send(`Read ${draft.chip}`, false), plain, 'whoever wrote it');
  assert.equal(await w.send(''), '', 'pictures alone');
  // a host that is closing holds no message back
  w.tabs.shares.sent = () => {
    throw new Error('closing');
  };
  assert.equal(await w.send(`Read ${draft.chip}`), `Read ${draft.chip}`);
});

test('CM-Z66: a chat not started yet is judged by what a session of its harness would get', async (t) => {
  const w = await world(t);
  const has = { tools: ['chrome_navigate'], yours: false, claude: false, codex: { chrome: false, computer: false }, backend: false };
  w.live.controllerPlans = new ControllerPlans({
    inputs: planInputs({
      tools: () => has.tools,
      yourChrome: () => has.yours,
      claude: { channel: () => true, nativeChromeOf: () => null, nativeChromeFor: () => has.claude },
      codex: {
        channel: () => true,
        loadedPath: () => null,
        nativeSurfaces: () => has.codex,
        iabAvailable: () => false,
        chromeBackend: () => ({ serves: () => false, available: () => has.backend }),
      },
      acp: { channel: () => true },
    }),
  });
  const all = async () => [await w.picks.pick(null, 'claude'), await w.picks.pick(null, 'codex'), await w.picks.pick(null, 'acp:kimi')];
  const later = { later: true };
  assert.deepEqual(await all(), [later, later, later]);
  // each harness's own way into Chrome
  Object.assign(has, { claude: true, codex: { chrome: true, computer: false } });
  assert.deepEqual(await all(), [{ why: 'other' }, { why: 'other' }, later]);
  // MoPilot serves Codex's own plugin: its thread has Chrome, and no chrome_* tool
  Object.assign(has, { tools: ['browser_click'], backend: true });
  assert.deepEqual(await all(), [{ why: 'other' }, { why: 'first' }, { why: 'none' }]);
  Object.assign(has, {
    tools: ['sage_browser_click'],
    yours: true,
    claude: false,
    codex: { chrome: false, computer: false },
    backend: false,
  });
  assert.deepEqual(await all(), [{ why: 'other' }, { why: 'other' }, { why: 'other' }], 'Your Chrome');
  assert.deepEqual(await w.picks.pick(null, 'nobody'), { why: 'none' }, 'a harness this build does not know');
});
