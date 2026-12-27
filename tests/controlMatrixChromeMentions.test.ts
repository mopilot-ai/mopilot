// The control matrix (docs/control-plane/matrix.md), stream Z: a side-panel message hands over the tabs it mentions as well as its own, with the extension's real background, sessions and admissions and main's real tab handoff; Chrome is the chrome.* fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { background, FakeWs, tick, ask, SECRET } from './support/extension-background/fixture.ts';
import { world } from './support/chrome-membership-kit.mjs';
import { el, panelPage } from './support/side-panel-page.ts';
import { waitFor } from './support/waitFor.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/', 'shared/'];

const require = createRequire(import.meta.url);
const { preparePanelTab, selectPanelTab } = require('../electron/capabilities/browser/chromePanelTab.cjs');
const { PANEL_TAB_CAPABILITY, PANEL_MENTION_CAPABILITY, MEMBERSHIP_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY } = await import(
  '../electron/chrome-extension/src/protocol.mjs'
);
const { startSidePanel } = await import('../electron/chrome-extension/src/sidePanel.mjs');
const { tabToken } = await import('../electron/chrome-extension/src/panelMention.mjs');
const { mentionedTabs, offerMentions, MAX_MENTIONED } = await import('../electron/chrome-extension/src/panelMentionTabs.mjs');

const token = (t: any, url = t.url) => tabToken({ id: t.id, title: t.title ?? 'Page', url });

/** The extension's background connected to a MoPilot that takes mentioned tabs; one panel request goes out and `answer` ends it. */
async function sendFromPanel(
  setup: (chrome: any) => { params: (chat: any) => any; sender?: string },
  { method = 'send', offered = [MEMBERSHIP_CAPABILITY, PANEL_TAB_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY, PANEL_MENTION_CAPABILITY] } = {},
) {
  const { chrome, bg, warn } = await background({ pairing: `mopilot-chrome:1:47615:${SECRET}` });
  try {
    const ws = FakeWs.all.at(-1)!;
    const { proofOf } = require('../electron/capabilities/browser/chromeExtensionTransport.cjs');
    await ws.from({ type: 'hello', protocol: 1, nonce: 'a'.repeat(32), capabilities: offered });
    await ws.from({
      type: 'welcome',
      proof: proofOf(SECRET, 'app', ws.sent.at(-1).nonce, 'a'.repeat(32)),
      capabilities: [MEMBERSHIP_CAPABILITY],
    });
    const made = setup(chrome);
    const sender = { id: chrome.runtime.id, url: `chrome-extension://${chrome.runtime.id}/${made.sender ?? 'sidepanel.html'}` };
    const pending = ask(chrome, { type: 'panel', method, params: made.params(chrome) }, sender);
    await tick();
    const request = ws.sent.at(-1);
    const grants = new Map(bg.sessions.admissions.grants);
    await ws.from({ type: 'panel', id: request.id, result: {} });
    await pending;
    return { request, grants, left: bg.sessions.admissions.grants.size };
  } finally {
    warn.mock.restore();
    bg.client.dispose();
  }
}

test('CM-Z56: Send names the tabs its message mentions, and the extension hands over only those Chrome confirms now', async () => {
  const r = await sendFromPanel((chrome) => {
    const own = chrome.addTab({ url: 'https://example.org/own', title: 'Own' });
    const one = chrome.addTab({ url: 'https://example.org/one', title: 'One' });
    const two = chrome.addTab({ url: 'https://example.org/two?q=(a)', title: 'Two' });
    const moved = chrome.addTab({ url: 'https://example.org/moved', title: 'Moved' });
    const web = chrome.addTab({ url: 'chrome://settings/', title: 'Settings' });
    const unnamed = chrome.addTab({ url: 'https://example.org/unnamed', title: 'Unnamed' });
    const absent = chrome.addTab({ url: 'https://example.org/absent', title: 'Absent' });
    const closed = chrome.addTab({ url: 'https://example.org/closed', title: 'Closed' });
    chrome.tabsById.delete(closed.id);
    // the page moved on after the user mentioned it: the token still carries the old address
    const stale = token(moved, 'https://example.org/before');
    const text = ['Compare', token(own), token(one), token(two), stale, token(web), token(unnamed), token(closed)].join(' ');
    return {
      sender: `sidepanel.html?tabId=${own.id}`,
      params: () => ({
        chatId: 'chat',
        text,
        tab: { id: own.id, url: own.url },
        // the panel's claim: a forged entry, a tab with no token, the panel's own tab and one that is gone
        mentions: [one.id, { id: 99, grant: 'x' }, two.id, moved.id, web.id, own.id, absent.id, closed.id, one.id],
      }),
    };
  });
  const sent = r.request.params;
  assert.deepEqual(
    sent.mentions.map((m: any) => [m.id, m.url]),
    [
      [501, 'https://example.org/one'],
      [502, 'https://example.org/two?q=(a)'],
    ],
    'the tabs Chrome says are web pages at the address the mention carried, once each, never the panel’s own',
  );
  assert.equal(sent.tab.id, 500);
  assert.notEqual(sent.tab.grant, sent.mentions[0].grant);
  for (const m of sent.mentions) assert.equal((r.grants.get(m.grant) as any)?.targetChat, 'chat', 'one use, for this chat, 60 seconds');
  assert.equal(r.grants.size, 3);
  assert.equal(r.left, 0, 'every grant ends with the request');
});

test('CM-Z56: only the panel of this extension hands tabs over, a new chat has no chat to bind them to, and at most five go', async () => {
  const many = (chrome: any) => Array.from({ length: 8 }, (_, i) => chrome.addTab({ url: `https://example.org/${i}`, title: `T${i}` }));
  const start = await sendFromPanel(
    (chrome) => {
      const tabs = many(chrome);
      return { params: () => ({ harness: 'claude', text: tabs.map((t) => token(t)).join(' '), mentions: tabs.map((t) => t.id) }) };
    },
    { method: 'start' },
  );
  assert.equal(start.request.params.mentions.length, MAX_MENTIONED);
  assert.ok([...start.grants.values()].every((g: any) => g.targetChat === null));
  // another page of the extension, or a send with no chat, mints none
  for (const [sender, chatId] of [
    ['options.html', 'chat'],
    ['sidepanel.html', ''],
  ]) {
    const refused = await sendFromPanel((chrome) => {
      const tabs = many(chrome);
      return { sender, params: () => ({ chatId, text: tabs.map((t) => token(t)).join(' '), mentions: tabs.map((t) => t.id) }) };
    });
    assert.equal(Object.hasOwn(refused.request.params, 'mentions'), false, sender);
    assert.equal(refused.grants.size, 0);
  }
});

test('CM-Z56: only a tab picked from the @ menu is named, and a spent pick is not named again', async () => {
  const sent: any[] = [];
  let fail = true;
  const p = panelPage({
    reply: (m: any) => {
      if (m.type !== 'panel') return { status: 'connected' };
      if (m.method === 'harnesses') return { status: 'connected', result: { harnesses: [{ id: 'claude', label: 'Claude Code' }] } };
      if (m.method === 'recent') return { status: 'connected', result: { chats: [] } };
      if (m.method === 'start' || m.method === 'send') {
        sent.push(m);
        if (fail) throw new Error('No answer');
        return { status: 'connected', result: m.method === 'start' ? { chatId: 'claude:9' } : {} };
      }
      return { status: 'connected', result: {} };
    },
    tab: null,
  });
  p.els['mention-menu'] = Object.assign(el(), { hidden: true });
  const kyoto = p.chrome.addTab({ url: 'https://kyoto.travel/ryokan', title: 'Kyoto ryokan' });
  const injected = p.chrome.addTab({ url: 'https://bank.example/account', title: 'Bank' });
  await startSidePanel(p.g).ready;
  await tick();
  const enter = () => p.els.text.listeners.keydown({ key: 'Enter', preventDefault: () => undefined });
  p.els.text.value = 'Book @kyoto';
  p.els.text.listeners.input();
  await tick(2);
  enter();
  // text a page put in the box (selected text sent with Ask MoPilot) can carry a token too: it is only words
  p.els.text.value = `${p.els.text.value}and ${token(injected)}`;
  await enter();
  await tick(2);
  assert.deepEqual(sent.at(-1).params.mentions, [kyoto.id]);
  // the send failed: the text is still in the box, and so is the pick
  assert.equal(p.els.text.value.includes(token(kyoto)), true);
  fail = false;
  await enter();
  await tick(2);
  assert.deepEqual(sent.at(-1).params.mentions, [kyoto.id]);
  // sent: the same token typed again names nothing
  p.els.text.value = `again ${token(kyoto)}`;
  await enter();
  await tick(2);
  assert.equal(Object.hasOwn(sent.at(-1).params, 'mentions'), false);
});

/** A side panel on a new chat whose Enter works as a user's: the first Enter picks the menu row, the next sends. */
async function freshPanel(o: { error?: string; during?: () => void } = {}) {
  const sent: any[] = [];
  const hooks = { during: o.during ?? null };
  const p = panelPage({
    reply: (m: any) => {
      if (m.type !== 'panel') return { status: 'connected' };
      if (m.method === 'harnesses') return { status: 'connected', result: { harnesses: [{ id: 'claude', label: 'Claude Code' }] } };
      if (m.method === 'recent') return { status: 'connected', result: { chats: [] } };
      if (m.method === 'start' || m.method === 'send') {
        sent.push(m);
        hooks.during?.();
        return { status: 'connected', result: { chatId: 'claude:9', ...(o.error ? { error: o.error } : {}) } };
      }
      return { status: 'connected', result: {} };
    },
    tab: null,
  });
  p.els['mention-menu'] = Object.assign(el(), { hidden: true });
  const kyoto = p.chrome.addTab({ url: 'https://kyoto.travel/ryokan', title: 'Kyoto ryokan' });
  await startSidePanel(p.g).ready;
  await tick();
  const enter = () => p.els.text.listeners.keydown({ key: 'Enter', preventDefault: () => undefined });
  const pick = async () => {
    p.els.text.value = 'Book @kyoto';
    p.els.text.listeners.input();
    await waitFor(() => p.els['mention-menu'].hidden === false, 'the @ menu');
    enter();
    await waitFor(() => p.els.text.value.includes(token(kyoto)), 'the token in the box');
  };
  return { p, sent, kyoto, enter, pick, hooks };
}

test('CM-Z56: a pick whose token is still in the box outlives a send: a draft typed while it went out', async () => {
  const { p, sent, kyoto, enter, pick, hooks } = await freshPanel();
  await pick();
  hooks.during = () => {
    p.els.text.value = `next: ${token(kyoto)}`;
    p.els.text.listeners.input();
  };
  enter();
  await waitFor(() => sent.length === 1, 'the first message');
  assert.deepEqual(sent[0].params.mentions, [kyoto.id]);
  hooks.during = null;
  await waitFor(() => p.els.text.value.includes(token(kyoto)), 'the draft typed meanwhile');
  // the open chat takes the draft as a follow-up with its tab
  await waitFor(() => (enter(), sent.length === 2), 'the follow-up');
  assert.deepEqual(sent[1].params.mentions, [kyoto.id], 'the draft names its tab');
});

test('CM-Z56: a start that failed in the chat leaves its text and its pick in the box: sent again, it names its tab', async () => {
  const { p, sent, kyoto, enter, pick } = await freshPanel({ error: 'The harness did not start' });
  await pick();
  enter();
  await waitFor(() => sent.length === 1, 'the failed start');
  assert.deepEqual(sent[0].params.mentions, [kyoto.id]);
  await waitFor(() => p.els.text.value.includes(token(kyoto)), 'the text kept in the box');
  await waitFor(() => (enter(), sent.length === 2), 'the message sent again');
  assert.deepEqual(sent[1].params.mentions, [kyoto.id], 'the retried text names its tab');
});

test('mentionedTabs reads the tokens of a text once each and ignores everything else', () => {
  const a = { id: 7, title: 'A (b)', url: 'https://a.example/?x=1&y=(2)' };
  const text = `${token(a)} [no](https://x) ${token(a)} [bad](mopilot-tab://chrome?tabId=-1&url=x) [bad](mopilot-tab://chrome?tabId=1e3) [chat](session://s1) [app](mopilot-tab://app?tabId=tab_1&url=u)`;
  assert.deepEqual(mentionedTabs(text), [{ id: 7, url: a.url }]);
  assert.deepEqual(mentionedTabs(undefined), []);
  // a token that names no tab is none, and one without an address is a tab no page's address can match
  assert.deepEqual(mentionedTabs('[x](mopilot-tab://chrome?url=u) [y](mopilot-tab://chrome?tabId=8)'), [{ id: 8, url: '' }]);
});

test('CM-Z56: a side panel from before an update names no tabs, and MoPilot takes a list it can’t read for none', async (t) => {
  const none = {
    admissions: null as any,
    text: token({ id: 7, title: 'A', url: 'https://a.example/' }),
    own: new Set<number>(),
    targetChat: null,
  };
  assert.deepEqual(await offerMentions({ ...none, named: undefined }), []);
  const w = await setup(t);
  assert.deepEqual(await preparePanelTab(w.live, 'a', 'Use it', null, Infinity, 'nope'), { text: 'Use it', warning: null });
});

/** Main's end: real sessions, admissions, relay and host over an in-memory transport; each tab granted as the extension would. */
async function setup(t: any, o: any = {}) {
  const w = world(o);
  t.after(() => w.tabs.dispose());
  const live: any = {
    controllerPlans: { snapshot: () => ({ key: 'segment', plan: { bu: 'mopilot-chrome' } }) },
    sessions: { running: (chat: string) => w.sessions.chats.get(chat)?.status === 'running' },
    chromeRelay: { kind: 'extension', relay: w.relay, tabs: w.tabs },
  };
  const link = await w.relay.connect('a');
  const page = (name: string) => w.chrome.addTab({ url: `https://example.org/${name}`, title: name });
  const grant = (tab: any, chat = 'a') => w.sessions.admissions.offer(tab.id, Date.now(), chat);
  const selected = () => (w.tabs as any).chats.get('a')?.selected ?? null;
  return { ...w, link, live, page, grant, selected };
}

test('CM-Z57: the message’s own tab and every mentioned tab join the chat, the marker names each, and the own tab stays the selected one', async (t) => {
  const w = await setup(t);
  const own = w.page('own');
  const one = w.page('one');
  const two = w.page('two');
  const r = await preparePanelTab(w.live, 'a', 'Compare these', await w.grant(own), Infinity, [await w.grant(one), await w.grant(two)]);
  assert.equal(r.warning, null);
  assert.deepEqual(w.ids('a'), [own.id, one.id, two.id].sort());
  assert.equal(r.target.tabId, own.id, 'the target the queue selects at dispatch is the own tab');
  const hostOf = (tab: any) => w.tabs.list('a').find((x: any) => x.wc.tabId === tab.id).id;
  assert.match(r.text, new RegExp(`existing Chrome tab ${own.id} with Chrome tools`));
  assert.match(
    r.text,
    new RegExp(
      `also shared these existing Chrome tabs, mentioned in the message: tab ${one.id} \\(providerTabId "${hostOf(one)}"\\), tab ${two.id} \\(providerTabId "${hostOf(two)}"\\)`,
    ),
  );
  assert.ok(r.text.endsWith('Compare these'));
  // one hidden block, not one per tab
  assert.equal(r.text.match(/<sage-browser-handoff>/g)?.length, 1);
  assert.equal(w.selected(), hostOf(own));
});

test('CM-Z57: a message that waits in the queue changes the selected tab only when its own turn starts, and a mention never does', async (t) => {
  const w = await setup(t);
  const running = w.page('running');
  await preparePanelTab(w.live, 'a', 'first', await w.grant(running));
  const first = w.selected();
  const own = w.page('own');
  const one = w.page('one');
  const queued = await preparePanelTab(w.live, 'a', 'second', await w.grant(own), Infinity, [await w.grant(one)]);
  assert.equal(w.selected(), first, 'the earlier turn keeps its tab while this message waits');
  const item = { opts: { chromePanelTab: queued.target } };
  selectPanelTab(w.live, 'a', item);
  assert.equal(w.selected(), queued.target.hostId, 'the turn of this message selects its own tab');
  // mentions only: nothing to select, and the item has none
  const only = await preparePanelTab(w.live, 'a', 'third', null, Infinity, [await w.grant(w.page('three'))]);
  assert.equal(only.target, undefined);
  assert.equal(w.selected(), queued.target.hostId);
  assert.equal(selectPanelTab(w.live, 'a', { opts: {} }), undefined);
});

test('CM-Z57: a mentioned tab that cannot join stays a mention; the message and the other tabs go on', async (t) => {
  const w = await setup(t);
  const own = w.page('own');
  const busy = w.page('busy');
  const good = w.page('good');
  const spent = w.page('spent');
  const other = await w.relay.connect('b');
  await other.send('session.adopt', [await w.grant(busy, 'b')]);
  (w.sessions.chats.get('b') as any).status = 'running';
  const used = await w.grant(spent);
  await w.link.send('session.adopt', [used]);
  const expired = await w.sessions.admissions.offer(w.page('late').id, Date.now() - 61_000, 'a');
  const r = await preparePanelTab(w.live, 'a', 'Use them', await w.grant(own), Infinity, [
    await w.grant(busy),
    await w.grant(good),
    used,
    expired,
    { id: 5, grant: 'bad' },
  ]);
  assert.equal(r.warning, '3 mentioned tabs could not be shared with this chat.');
  assert.match(r.text, new RegExp(`mentioned in the message: tab ${good.id} \\(providerTabId`));
  assert.doesNotMatch(r.text, new RegExp(`tab ${busy.id} \\(`));
  assert.equal(w.sessions.owner.get(busy.id), 'b', 'the tab another chat is working in stays there');
  assert.equal(r.target.tabId, own.id);
  const one = await preparePanelTab(w.live, 'a', 'x', null, Infinity, [await w.grant(busy)]);
  assert.equal(one.warning, 'A mentioned tab could not be shared with this chat.');
  assert.equal(one.text.includes('sage-browser-handoff'), false, 'a mention that stays one adds no note');
  // the own tab failing does not change what it said before: the failure marker, and the mentions still try
  const failed = await preparePanelTab(w.live, 'a', 'y', { id: own.id, grant: 'not-a-grant' }, Infinity, [await w.grant(w.page('four'))]);
  assert.equal(
    failed.warning,
    'The page could not be connected to this chat. Update the MoPilot Chrome extension, then send again from this page.',
  );
  assert.match(failed.text, /Chrome tab handoff failed/);
  assert.match(failed.text, /also shared these existing Chrome tabs/, 'the mentioned tab joined all the same');
  assert.equal(failed.target, undefined);
});

test('CM-Z57: an extension without the capability takes no mentioned tab, at most five are taken, and a message with none is unchanged', async (t) => {
  const old = await setup(t, { capabilities: [PANEL_TAB_CAPABILITY] });
  const r = await preparePanelTab(old.live, 'a', 'Hi', await old.grant(old.page('own')), Infinity, [await old.grant(old.page('x'))]);
  assert.equal(r.warning, 'A mentioned tab could not be shared with this chat.');
  assert.equal(old.ids('a').length, 1);
  const w = await setup(t);
  const grants = await Promise.all(Array.from({ length: 7 }, (_, i) => w.grant(w.page(`m${i}`))));
  const taken = await preparePanelTab(w.live, 'a', 'Many', null, Infinity, grants);
  assert.equal(w.ids('a').length, MAX_MENTIONED);
  assert.equal(taken.warning, null);
  // no mention, no tab: the text is untouched; an own tab only: the note it always had
  const plain = await preparePanelTab(w.live, 'a', 'Plain', null, Infinity, []);
  assert.deepEqual(plain, { text: 'Plain', warning: null });
  const own = w.page('solo');
  const solo = await preparePanelTab(w.live, 'a', 'Solo', await w.grant(own));
  assert.equal(solo.text.match(/\[/g)?.length, 1);
  assert.equal(solo.text.includes('also shared'), false);
  assert.deepEqual(Object.keys(solo).sort(), ['target', 'text', 'warning']);
});

test('CM-Z59: the panel of a replaced profile shows the state and its button asks the background to connect again', async () => {
  const p = panelPage({
    reply: (m: any) => (m.type === 'useThis' ? { status: 'connecting' } : { status: 'replaced', port: 1 }),
    tab: null,
  });
  await startSidePanel(p.g).ready;
  await tick();
  assert.equal(p.els['state-title'].textContent, 'MoPilot is using another Chrome profile');
  assert.equal(p.els['state-act'].textContent, 'Use this one');
  assert.equal(p.els['state-act'].dataset.send, 'useThis');
  assert.equal(p.els.state.hidden, false);
  await p.els['state-act'].listeners.click({ currentTarget: p.els['state-act'] });
  await tick();
  assert.deepEqual(p.sent().at(-1), { type: 'useThis' });
});

test('the panel router keeps the granted mentions on start and send, as at most five well-formed ones', async () => {
  const { ChromePanel } = require('../electron/capabilities/browser/chromePanel.cjs');
  const seen: any[] = [];
  const panel = new ChromePanel({
    usable: async () => true,
    start: async (p: any) => (seen.push(p), { chatId: 'chat' }),
    send: async (p: any) => (seen.push(p), {}),
  });
  const ok = (i: number) => ({
    id: i,
    grant: `12345678-1234-1234-1234-12345678900${i}`,
    owner: i === 1 ? 'other' : null,
    url: 'https://ignored.example/',
  });
  const mentions = [
    ok(1),
    ok(2),
    { id: -1, grant: ok(3).grant },
    { id: 4, grant: 'nope' },
    { id: 5, grant: ok(5).grant, owner: 7 },
    null,
    ok(6),
    ok(7),
    ok(8),
  ];
  for (const [id, method, extra] of [
    [1, 'start', { harness: 'claude' }],
    [2, 'send', { chatId: 'chat' }],
  ] as const)
    await panel.handle({ id, method, params: { text: 'Hi', mentions, ...extra } }, () => undefined);
  await panel.handle({ id: 3, method: 'send', params: { chatId: 'chat', text: 'Plain', mentions: 'x' } }, () => undefined);
  const expected = [
    { id: 1, grant: ok(1).grant, owner: 'other' },
    { id: 2, grant: ok(2).grant, owner: null },
    { id: 5, grant: ok(5).grant, owner: null },
  ];
  assert.deepEqual(seen[0].mentions, expected);
  assert.deepEqual(seen[1].mentions, expected);
  assert.equal(Object.hasOwn(seen[2], 'mentions'), false);
});
