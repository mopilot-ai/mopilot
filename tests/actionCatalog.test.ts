// The command palette's actions (src/session/actionCatalog.ts): every app action of the shortcut catalog and the open chat's own, each calling the handler the menus and keys call; dimmed with why when it can't run; instant with 2,000 chats.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
import { SHORTCUT_ACTIONS } from '../shared/shortcuts.mjs';

const store = fakeStore<any>({ pinned: {}, unread: {}, threads: {}, runtime: {}, prefs: {} });
const calls: any[][] = [];
const record =
  (name: string) =>
  async (...args: any[]) =>
    void calls.push([name, ...args]);
mockSource('src/lib/hostChats.ts', { onMachineNow: () => false });
stubStore({
  setState: store.setState,
  getState: store.getState,
  toast: () => undefined,
  toastFailure: () => () => undefined,
  setPrefs: record('prefs'),
  compactThread: record('compact'),
  openChatPicker: (...a: unknown[]) => calls.push(['picker', ...a]),
  archiveThread: record('archive'),
  forkThread: record('fork'),
});
mockSource('src/session/open.ts', { showInFinder: (p: string) => void calls.push(['finder', p]) });
installNativeStub({ clipboard: { write: async () => undefined } });
const { paletteActions, actionMatches } = await import('../src/session/actionCatalog.ts');
const { shortcutRunner } = await import('../src/session/shortcutRunner.ts');

const ctx = (o: object = {}) => ({ chatId: 'c1', pinned: false, folder: '/work', compactBlocked: null, ...o });
const byId = (rows: ReturnType<typeof paletteActions>, id: string) => rows.find((r) => r.id === id)!;

beforeEach(() => {
  store.reset({ pinned: {}, unread: {}, threads: {}, runtime: {}, prefs: {} });
  calls.length = 0;
  shortcutRunner.current = (id: string) => void calls.push(['shortcut', id]);
  shortcutRunner.blocked = null;
});

test('every app action of the shortcut catalog is a row, keyed by its shortcut, except those that only act inside a browser page or a terminal, or close what has the focus', () => {
  const rows = paletteActions(ctx());
  const shortcutIds = new Set(rows.flatMap((r) => (r.id.startsWith('app-') ? [r.id.slice(4)] : [])));
  for (const a of SHORTCUT_ACTIONS) {
    const left =
      a.scope === 'browser' ||
      a.scope === 'terminal' ||
      /^(chat|recent)-\d$/.test(a.id) ||
      ['command-menu', 'close-tab', 'close-other-tabs'].includes(a.id);
    const own = ['pin', 'rename', 'archive', 'mark-unread', 'model-picker'].includes(a.id);
    assert.equal(shortcutIds.has(a.id), !left && !own, a.id);
  }
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'ids are unique');
  assert.equal(byId(rows, 'app-toggle-sidebar').title, 'Toggle sidebar');
  assert.equal(byId(rows, 'app-toggle-sidebar').shortcutId, 'toggle-sidebar');
  byId(rows, 'app-toggle-sidebar').run();
  assert.deepEqual(calls, [['shortcut', 'toggle-sidebar']], 'the window dispatcher runs it, as its key does');
});

test('the open chat has pin, rename, archive, fork, unread, link, title, agent, model, compact and folder rows, each on the shared handler', async () => {
  store.setState({
    runtime: { c1: { turns: [{ id: 't', items: [{ type: 'userMessage', content: [{ type: 'text', text: 'hello' }] }] }] } },
  });
  const rows = paletteActions(ctx());
  assert.deepEqual(
    rows.filter((r) => r.section === 'Chat').map((r) => r.title),
    [
      'Pin chat',
      'Rename chat',
      'Archive chat',
      'Fork chat',
      'Move to project…',
      'Mark chat as unread',
      'Copy chat link',
      'Regenerate chat title',
      'Switch agent',
      'Change model or effort',
      'Compact chat',
      'Open chat folder',
    ],
  );
  assert.ok(rows.filter((r) => r.section === 'Chat').every((r) => r.unavailable === null && r.needsChat));
  for (const id of ['chat-pin', 'chat-rename', 'chat-archive', 'chat-unread']) byId(rows, id).run();
  assert.deepEqual(
    calls.map((c) => c[1]),
    ['pin', 'rename', 'archive', 'mark-unread'],
  );
  assert.deepEqual(
    ['chat-pin', 'chat-rename', 'chat-archive', 'chat-unread', 'chat-model'].map((id) => byId(rows, id).shortcutId),
    ['pin', 'rename', 'archive', 'mark-unread', 'model-picker'],
  );
  calls.length = 0;
  for (const id of ['chat-fork', 'chat-agent', 'chat-model', 'chat-compact', 'chat-folder']) await byId(rows, id).run();
  byId(rows, 'chat-link').run();
  await byId(rows, 'chat-title').run();
  assert.deepEqual(calls.slice(0, 5), [
    ['fork', 'c1'],
    ['picker', 'c1', { harness: true }],
    ['picker', 'c1'],
    ['compact', 'c1'],
    ['finder', '/work'],
  ]);
});

test('Pin reads as Unpin for a pinned chat; the themes set the preference', () => {
  const rows = paletteActions(ctx({ pinned: true }));
  assert.equal(byId(rows, 'chat-pin').title, 'Unpin chat');
  assert.deepEqual(
    rows.filter((r) => r.section === 'Appearance').map((r) => r.title),
    ['Theme: System', 'Theme: Light', 'Theme: Dark', 'Hide private details'],
  );
  byId(rows, 'theme-dark').run();
  assert.deepEqual(calls, [['prefs', { theme: 'dark' }]]);
});

test('without a chat, its rows are dimmed with why and do nothing; app actions that need none stay available', () => {
  const rows = paletteActions(ctx({ chatId: null, folder: '' }));
  const chat = rows.filter((r) => r.section === 'Chat');
  assert.ok(chat.every((r) => r.unavailable === 'Open a chat first' && r.needsChat));
  for (const r of chat) r.run();
  assert.deepEqual(calls, []);
  assert.equal(byId(rows, 'app-copy-code').unavailable, 'Open a chat first', 'an app action of the chat scope needs one too');
  assert.equal(byId(rows, 'app-copy-code').needsChat, true);
  assert.equal(byId(rows, 'app-toggle-sidebar').unavailable, null);
  assert.equal(byId(rows, 'app-toggle-sidebar').needsChat, false);
});

test('an app action that can do nothing in this window is dimmed with the reason its menu item gives', () => {
  shortcutRunner.blocked = (id) => (id === 'back' ? 'Nothing to go back to' : null);
  const rows = paletteActions(ctx());
  assert.equal(byId(rows, 'app-back').unavailable, 'Nothing to go back to');
  assert.equal(byId(rows, 'app-forward').unavailable, null);
});

test('a chat that cannot do an action says why in a few words: compact, folder and title', () => {
  const rows = paletteActions(ctx({ folder: '', compactBlocked: "This agent can't compact chats." }));
  assert.equal(byId(rows, 'chat-compact').unavailable, "This agent can't compact chats.");
  assert.equal(byId(rows, 'chat-folder').unavailable, 'No folder on this Mac');
  assert.equal(byId(rows, 'chat-title').unavailable, 'No message to name');
  // a window whose dispatcher is not mounted yet does nothing rather than throwing
  shortcutRunner.current = null;
  for (const r of rows.filter((x) => x.id.startsWith('app-'))) r.run();
  assert.deepEqual(calls, []);
});

test('a query matches a title when every word of it is there, in any order and case', () => {
  assert.equal(actionMatches('Toggle sidebar', ''), true);
  assert.equal(actionMatches('Toggle sidebar', 'SIDE tog'), true);
  assert.equal(actionMatches('Toggle sidebar', 'sidebar panel'), false);
});

test('the actions and a search over 2,000 chats stay instant', async () => {
  const { mergeChatSearch } = await import('../src/lib/chatSearch.ts');
  const chats = Array.from({ length: 2000 }, (_, i) => ({
    id: `c${i}`,
    title: `Chat number ${i} about ${i % 7 ? 'login' : 'billing'}`,
    updatedAt: i,
  }));
  const keystroke = () => {
    const rows = paletteActions(ctx()).filter((r) => actionMatches(r.title, 'pin'));
    const hits = mergeChatSearch({ local: chats, titleOf: (c: any) => c.title, term: 'billing', limit: 20 });
    assert.ok(rows.length && hits.length === 20);
  };
  keystroke();
  const times = Array.from({ length: 15 }, () => {
    const t0 = performance.now();
    keystroke();
    return performance.now() - t0;
  }).sort((a, b) => a - b);
  // the median, on a machine other runs share: a frame is 16 ms, and this is well inside a typing pause
  assert.ok(times[7] < 60, `one keystroke took ${times[7].toFixed(1)} ms`);
});
