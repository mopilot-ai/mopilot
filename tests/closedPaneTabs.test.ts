// "Reopen closed tab" (src/store/closedPaneTabs.ts), over the real store: what a person closed comes back where it stood, one by one, in the
// chat it belongs to; what a program closed, or cannot be made again, does not.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tick } from './support/async-scenarios.ts';
import './support/dom.ts';
import { impl, listeners, loadStore } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const { askClosePaneTab } = await import('../src/store/paneTabPins.ts');
const { CLOSED_TABS, canReopenTab, forgetClosedTabs, reopenClosedTab } = await import('../src/store/closedPaneTabs.ts');
const { panesOf } = await import('../src/lib/terminalLayout.ts');
const { partitionOf } = await import('../shared/browserProfiles.mjs');

const st = () => S.useStore.getState();
const set = S.useStore.setState;
const kinds = () => st().paneTabs.map((t: any) => t.title ?? t.kind);
const front = () => st().paneTabs.find((t: any) => t.id === st().paneActive) as any;
const close = async (id: string) => {
  askClosePaneTab(id);
  await tick();
};
const split = { dir: 'row', a: { pane: 't1' }, b: { pane: 'side' }, ratio: 0.4 };
const TABS = [
  { id: 'changes', kind: 'changes' },
  {
    id: 'b1',
    kind: 'browser',
    title: 'Docs',
    ownerChat: 'c1',
    url: 'https://a.test/',
    customTitle: 'My docs',
    browserPartition: 'persist:p1',
  },
  { id: 'file:c1:/r/a.ts', kind: 'file', title: 'a.ts', ownerChat: 'c1', path: '/r/a.ts', line: 4 },
  { id: 't1', kind: 'terminal', title: 'shell', ownerChat: 'c1', cwd: '/r', termLayout: split, termFocus: 'side' },
];
const open = (paneTabs: any[] = TABS, more: object = {}) =>
  set({ route: { name: 'thread', id: 'c1' }, paneTabs, paneActive: 'changes', diffPanel: { open: true }, ...more } as any);

beforeEach(() => {
  resetState();
  while (canReopenTab()) reopenClosedTab();
  for (const chat of ['c1', 'c2']) forgetClosedTabs(chat);
  localStorage.clear();
  open();
});

test('each tab comes back in its place and in front, the last closed first', async () => {
  assert.equal(canReopenTab(), false);
  reopenClosedTab();
  assert.equal(st().paneTabs.length, 4, 'with nothing closed the key does nothing');
  await close('b1');
  await close('file:c1:/r/a.ts');
  assert.deepEqual(kinds(), ['changes', 'shell']);
  assert.equal(canReopenTab(), true);
  reopenClosedTab();
  assert.deepEqual(kinds(), ['changes', 'a.ts', 'shell']);
  assert.deepEqual(front(), TABS[2], 'a file is the same tab again');
  reopenClosedTab();
  assert.deepEqual(kinds(), ['changes', 'Docs', 'a.ts', 'shell']);
  const page = front();
  assert.notEqual(page.id, 'b1', 'the page ended with its tab: this is a new one');
  assert.deepEqual({ ...page, id: 'b1' }, { ...TABS[1], fromBefore: true }, 'with its name, address and sign-ins');
  assert.equal(canReopenTab(), false);
});

test('a terminal comes back as new shells in the same folder and arrangement', async () => {
  await close('t1');
  reopenClosedTab();
  const tab = front();
  const [left, right] = panesOf(tab.termLayout);
  assert.equal(new Set([left, right, 't1', 'side']).size, 4, 'no shell takes the id of one that ended');
  assert.deepEqual([tab.id, tab.termFocus, tab.cwd, tab.termLayout.ratio], [left, right, '/r', 0.4]);
  // one whose first pane was closed before, and one that was never split
  open([
    { ...TABS[3], id: 'gone', termFocus: undefined },
    { id: 'one', kind: 'terminal', ownerChat: 'c1' },
  ] as any);
  await close('one');
  await close('gone');
  reopenClosedTab();
  assert.equal(panesOf(front().termLayout).includes(front().id), false);
  assert.equal(front().termFocus, undefined);
  reopenClosedTab();
  assert.deepEqual(front().termLayout, { pane: front().id });
});

test('tabs closed together find their places again', async () => {
  S.closeOtherPaneTabs('file:c1:/r/a.ts', 'others');
  await tick();
  assert.deepEqual(kinds(), ['a.ts']);
  for (const now of [
    ['changes', 'a.ts'],
    ['changes', 'Docs', 'a.ts'],
    ['changes', 'Docs', 'a.ts', 'shell'],
  ]) {
    reopenClosedTab();
    assert.deepEqual(kinds(), now);
  }
});

test('a chat gets only its own tabs back, and a deleted one none', async () => {
  await close('b1');
  set({ route: { name: 'thread', id: 'c2' } } as any);
  assert.equal(canReopenTab(), false);
  reopenClosedTab();
  assert.equal(st().paneTabs.length, 3);
  set({ route: { name: 'thread', id: 'c1' } } as any);
  forgetClosedTabs('c2');
  assert.equal(canReopenTab(), true, 'another chat was deleted');
  S.closeOwnedPaneTabs('c1');
  assert.equal(canReopenTab(), false);
});

test('what a program closed, or cannot be made again, is not remembered; an agent’s page comes back as the chat’s own', async () => {
  window.confirm = () => true;
  S.closePaneTab('b1');
  assert.equal(canReopenTab(), false, 'a page that closed itself');
  open([
    { id: 'changes', kind: 'changes' },
    { id: 'blank', kind: 'browser', ownerChat: 'c1' },
    { id: 'ssh', kind: 'terminal', ownerChat: 'c1', command: ['ssh'] },
    { id: 'aside', kind: 'chat', threadId: 'side1' },
    { id: 'agent', kind: 'browser', agentChat: 'c1', agentTab: 'k1', url: 'https://b.test/', title: 'Result' },
    // a machine's page: its address may be that machine's own localhost
    { id: 'there', kind: 'browser', agentChat: 'c1', agentTab: '["host","m1","t1"]', url: 'http://localhost:3000/' },
  ]);
  for (const id of ['blank', 'ssh', 'aside', 'there']) {
    await close(id);
    assert.equal(canReopenTab(), false, id);
  }
  await close('agent');
  reopenClosedTab();
  const { id, ...page } = front();
  assert.deepEqual(page, { kind: 'browser', url: 'https://b.test/', title: 'Result', ownerChat: 'c1', fromBefore: true });
});

test('one that is open again is skipped, one the person kept is not closed, and only the latest are remembered', async () => {
  await close('b1');
  await close('file:c1:/r/a.ts');
  S.openPaneTab('file', { path: '/r/a.ts', ownerChat: 'c1', title: 'a.ts' });
  const again = st().paneTabs.find((t: any) => t.kind === 'file')!.id;
  set((s: any) => ({ paneTabs: s.paneTabs.map((t: any) => (t.id === again ? { ...t, id: 'file:c1:/r/a.ts' } : t)) }));
  reopenClosedTab();
  assert.equal(front().title, 'Docs', 'the file is on screen already');
  await close('file:c1:/r/a.ts');
  reopenClosedTab();
  assert.equal(front().kind, 'file');
  assert.equal(canReopenTab(), false, 'closed twice, it is remembered once');
  // a pinned tab the person keeps
  set((s: any) => ({ paneTabs: s.paneTabs.map((t: any) => ({ ...t, pinned: true })) }));
  window.confirm = () => false;
  await close('changes');
  assert.equal(canReopenTab(), false);

  const many = Array.from({ length: CLOSED_TABS + 3 }, (_, n) => ({ id: `f${n}`, kind: 'file', ownerChat: 'c1', path: `/r/${n}` }));
  open([{ id: 'changes', kind: 'changes' }, ...many]);
  for (const { id } of many) await close(id);
  let back = 0;
  while (canReopenTab()) {
    reopenClosedTab();
    back++;
  }
  assert.equal(back, CLOSED_TABS);
  assert.equal(
    st().paneTabs.some((t: any) => t.id === 'f2'),
    false,
    'the oldest are let go',
  );
});

test('with the pane closed it opens, in full view when Changes would', async () => {
  open([{ id: 'changes', kind: 'changes' }]);
  await close('changes');
  assert.equal(st().diffPanel.open, false);
  set((s: any) => ({ prefs: { ...s.prefs, fullViewDefault: true } }));
  reopenClosedTab();
  assert.deepEqual([st().diffPanel.open, st().paneActive, st().paneFull], [true, 'changes', true]);
});

test('Changes and Background tasks have one id in every chat: each chat gets its own back', async () => {
  const at = (id: string) => set({ route: { name: 'thread', id } } as any);
  open([{ id: 'changes', kind: 'changes' }, TABS[2]]);
  await close('changes');
  at('c2');
  assert.equal(canReopenTab(), false, 'it was closed in the other chat');
  set({ paneTabs: [{ id: 'changes', kind: 'changes' }], paneActive: 'changes', diffPanel: { open: true } } as any);
  await close('changes');
  assert.equal(canReopenTab(), true);
  at('c1');
  reopenClosedTab();
  assert.deepEqual(kinds()[0], 'changes', 'closing it in another chat did not take this one’s');
  assert.equal(canReopenTab(), false);
  at('c2');
  set({ paneTabs: [] } as any);
  assert.equal(canReopenTab(), true);
  forgetClosedTabs('c2');
  assert.equal(canReopenTab(), false, 'the chat is gone');
});

test('two chats’ plans are two tabs: closing one leaves the other, and each comes back in its own chat', async () => {
  const plan = (chat: string) => {
    set({ route: { name: 'thread', id: chat } } as any);
    S.openPaneTab('plan', { threadId: chat, title: `Plan of ${chat}` });
    return st().paneActive;
  };
  open([]);
  const [one, two] = [plan('c1'), plan('c2')];
  assert.deepEqual(kinds(), ['Plan of c1', 'Plan of c2']);
  assert.equal(plan('c2'), two, 'a chat has one');
  await close(two);
  assert.deepEqual(kinds(), ['Plan of c1']);
  await close(one);
  reopenClosedTab();
  assert.deepEqual(kinds(), ['Plan of c2'], 'the chat in view is c2');
  assert.equal(canReopenTab(), false);
  set({ route: { name: 'thread', id: 'c1' } } as any);
  assert.equal(canReopenTab(), true);
  // on the home page they belong to no chat
  set({ route: { name: 'home' }, paneTabs: [] } as any);
  S.openPaneTab('usage');
  S.openPaneTab('usage');
  assert.deepEqual(kinds(), ['usage']);
});

test('a deleted browser profile takes its closed tabs along; a list that can’t be read takes none', async () => {
  const tab = (id: string, browserPartition?: string) => ({
    id,
    kind: 'browser',
    title: id,
    ownerChat: 'c1',
    url: 'https://a.test/',
    browserPartition,
  });
  const changed = () => listeners['browser.profiles.onChanged']();
  open([tab('work', partitionOf('0badc0de')), tab('home', partitionOf('0badcafe')), tab('usual')]);
  for (const id of ['work', 'home', 'usual']) await close(id);
  for (const answer of [async () => ({ profiles: [], error: 'unreadable' }), async () => Promise.reject(new Error('busy'))]) {
    impl['browser.profiles.state'] = answer;
    changed();
    await tick();
  }
  impl['browser.profiles.state'] = async () => ({ profiles: [{ id: '0badcafe', name: 'Home' }] });
  changed();
  await tick();
  const back: string[] = [];
  while (canReopenTab()) {
    reopenClosedTab();
    back.push(front().title);
  }
  assert.deepEqual(back, ['usual', 'home']);
});
