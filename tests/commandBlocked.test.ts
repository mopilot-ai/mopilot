// A command that can do nothing says so (src/session/commandBlocked.ts): the palette dims its row with the reason, a press in the app's
// menu shows it, and a key stays quiet. Bug bash 2026-12: Back, Find in Chat, Close Split View and more did nothing without a word.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { SHORTCUT_ACTIONS } from '../shared/shortcuts.mjs';

export const GUARDS = ['electron/app/menu.cjs', 'src/session/commandBlocked.ts'];

installNativeStub({});
const { useStore } = await import('../src/store/core.ts');
const { noteClosedTabs } = await import('../src/store/closedPaneTabs.ts');
const { NO_SPLIT } = await import('../src/store/split.ts');
const { setDocked } = await import('../src/lib/docked.ts');
const { commandBlocked, sayWhyNot } = await import('../src/session/commandBlocked.ts');
const { NO_CHAT } = await import('../src/session/shortcutRunner.ts');

const fresh = useStore.getState();
const set = (patch: object) => useStore.setState(patch as never);
/** A new chat, with no history, no tab and no other chat. */
const HOME = { chatId: null, ids: [] as string[] };
const chat = (id = 'a', ids = [id]) => (set({ route: { name: 'thread', id } }), { chatId: id, ids });
beforeEach(() => {
  setDocked(false);
  document.body.innerHTML = '';
  useStore.setState({ ...fresh, route: { name: 'home' } } as never, true);
});

test('history: Back and Forward say when there is nowhere to go', () => {
  assert.equal(commandBlocked('back', HOME), 'Nothing to go back to');
  assert.equal(commandBlocked('forward', HOME), 'Nothing to go forward to');
  set({ back: [{ name: 'home' }], forward: [{ name: 'home' }] });
  assert.equal(commandBlocked('back', HOME), null);
  assert.equal(commandBlocked('forward', HOME), null);
});

test('Previous and Next Chat need another chat, or tabs of the side pane to step through', () => {
  for (const id of ['prev-chat', 'next-chat']) {
    assert.equal(commandBlocked(id, HOME), 'No other chat');
    assert.equal(commandBlocked(id, chat('a')), 'No other chat');
    assert.equal(commandBlocked(id, chat('a', ['a', 'b'])), null);
    assert.equal(commandBlocked(id, { chatId: null, ids: ['a'] }), null, 'from a new chat, the one chat there is');
    const alone = chat('a');
    set({
      paneTabs: [
        { id: 't1', kind: 'files' },
        { id: 't2', kind: 'changes' },
      ],
      diffPanel: { open: true },
    });
    assert.equal(commandBlocked(id, alone), null);
    set({ diffPanel: { open: false } });
    assert.equal(commandBlocked(id, alone), 'No other chat', 'tabs of a closed pane are not stepped through');
    set({ paneTabs: [] });
  }
});

test('Next Chat Needing Attention says when no other chat does: the one on screen is where the person is', () => {
  const at = chat('a', ['a', 'b']);
  assert.equal(commandBlocked('next-attention', at), 'No other chat needs attention');
  set({ unread: { a: true } });
  assert.equal(commandBlocked('next-attention', at), 'No other chat needs attention');
  set({ unread: { a: true, b: true } });
  assert.equal(commandBlocked('next-attention', at), null);
});

test('Find in Chat searches a chat that a page shows without being its route, a bot’s or MoMo’s; the summary has none there', () => {
  const page = '<div class="thread-view" data-thread-id="bot-home"></div>';
  for (const name of ['bots', 'momo']) {
    set({ route: { name } });
    document.body.innerHTML = page;
    assert.equal(commandBlocked('find-in-chat', HOME), null, name);
    assert.equal(commandBlocked('toggle-summary', HOME), NO_CHAT, name);
    document.body.innerHTML = `<div hidden>${page}</div>`;
    assert.equal(commandBlocked('find-in-chat', HOME), NO_CHAT, `${name}: a side pane's chat, kept but hidden`);
  }
});

test('Find in Chat and the summary need a chat on screen; a file with the focus is searched instead', () => {
  for (const id of ['find-in-chat', 'toggle-summary']) assert.equal(commandBlocked(id, HOME), NO_CHAT, id);
  for (const id of ['find-in-chat', 'toggle-summary']) assert.equal(commandBlocked(id, chat()), null, id);
  // Settings covers a split pane that still has the focus
  set({ route: { name: 'settings' }, split: { ...NO_SPLIT, panes: [{ chatId: 'b', weight: 1 }], focus: 'b' } });
  assert.equal(commandBlocked('find-in-chat', { chatId: 'b', ids: ['b'] }), NO_CHAT);
  document.body.innerHTML = '<div class="file-view"><textarea></textarea></div>';
  document.querySelector('textarea')!.focus();
  assert.equal(commandBlocked('find-in-chat', HOME), null);
  assert.equal(commandBlocked('toggle-summary', HOME), NO_CHAT);
});

test('the side pane shows beside a chat or a new chat, so its commands say to open one anywhere else', () => {
  const ids = ['open-browser-tab', 'open-changes', 'toggle-changes', 'toggle-files', 'toggle-workspace'];
  for (const id of ids) assert.equal(commandBlocked(id, HOME), null, id);
  set({ route: { name: 'scheduled' } });
  for (const id of ids) assert.equal(commandBlocked(id, HOME), NO_CHAT, id);
  // the terminal under the page shows anywhere; beside the chat it is one of those tabs
  set({ prefs: { ...fresh.prefs, defaultTerminal: 'bottom' } });
  assert.equal(commandBlocked('open-terminal', HOME), null);
  set({ prefs: { ...fresh.prefs, defaultTerminal: 'right' } });
  assert.equal(commandBlocked('open-terminal', HOME), NO_CHAT);
});

test('the layout commands need a tab', () => {
  set({ route: { name: 'scheduled' } });
  assert.equal(commandBlocked('cycle-layout', HOME), NO_CHAT);
  const at = chat();
  assert.equal(commandBlocked('cycle-layout', at), 'No tab is open');
  assert.equal(commandBlocked('full-view', at), 'No tab is open');
  set({ paneTabs: [{ id: 't1', kind: 'files' }] });
  assert.equal(commandBlocked('cycle-layout', at), null, 'it brings the closed pane back');
  assert.equal(commandBlocked('full-view', at), 'No tab is open');
  set({ paneTabs: [], diffPanel: { open: true } });
  assert.equal(commandBlocked('cycle-layout', at), null);
  assert.equal(commandBlocked('full-view', at), null);
});

test('Reopen Closed Tab says when none was closed', () => {
  assert.equal(commandBlocked('reopen-tab', chat()), 'No closed tab to reopen');
  noteClosedTabs([{ id: 't1', kind: 'files' } as never]);
  assert.equal(commandBlocked('reopen-tab', chat()), null);
  set({ route: { name: 'scheduled' } });
  assert.equal(commandBlocked('reopen-tab', HOME), NO_CHAT);
});

test('split view commands need a split, and closing one needs its pane', () => {
  for (const id of ['next-pane', 'prev-pane', 'close-split']) assert.equal(commandBlocked(id, chat()), 'No split view is open', id);
  const panes = [{ chatId: 'b', weight: 1 }];
  set({ split: { ...NO_SPLIT, panes } });
  assert.equal(commandBlocked('next-pane', chat()), null);
  assert.equal(commandBlocked('close-split', chat()), 'Click the pane you want to close');
  set({ split: { ...NO_SPLIT, panes, focus: 'b' } });
  assert.equal(commandBlocked('close-split', chat()), null);
  set({ route: { name: 'settings' } });
  assert.equal(commandBlocked('next-pane', HOME), 'No split view is open', 'Settings shows its page alone');
});

test('Toggle Sidebar has none to toggle in Settings', () => {
  assert.equal(commandBlocked('toggle-sidebar', HOME), null);
  set({ route: { name: 'settings' } });
  assert.equal(commandBlocked('toggle-sidebar', HOME), 'Not available in Settings');
});

test('a docked window has nothing beside the chat; what opens something still does, for later', () => {
  const at = chat();
  setDocked(true);
  assert.equal(commandBlocked('toggle-sidebar', at), 'Not while a chat is using your computer');
  assert.equal(commandBlocked('open-browser-tab', at), null);
});

test("any other command goes by its scope: a chat's needs one, a message box's needs a box, the app's always acts", () => {
  assert.equal(commandBlocked('pin', HOME), NO_CHAT);
  assert.equal(commandBlocked('pin', chat()), null);
  assert.equal(commandBlocked('model-picker', HOME), NO_CHAT);
  document.body.innerHTML = '<div data-composer-chat=""></div>';
  assert.equal(commandBlocked('model-picker', HOME), null);
  assert.equal(commandBlocked('new-chat', HOME), null);
  assert.equal(commandBlocked('no-such-command', HOME), null);
});

test('a press in the menu says why; a key, and a command that brings something along, go straight through', () => {
  const got: unknown[][] = [];
  const send = sayWhyNot(
    (...a) => void got.push(a),
    () => HOME,
  );
  const said = () => useStore.getState().toasts.map((t) => t.text);
  send('shortcut', { id: 'back' });
  send('toggle-summary');
  assert.deepEqual(said(), ['Nothing to go back to', NO_CHAT]);
  assert.equal(got.length, 0);
  set({ route: { name: 'scheduled' }, prefs: { ...fresh.prefs, defaultTerminal: 'right' } });
  // a window brought up for the terminal is told to show it
  send('open-terminal', 'reveal');
  assert.equal(said().length, 3);
  const through: [string, unknown?][] = [
    ['shortcut', { id: 'back', combo: '⌘[' }],
    ['shortcut', { id: 'new-chat' }],
    ['shortcut', null],
    ['open-browser-tab', 'https://example.com/'],
    ['docked', false],
    ['about'],
  ];
  for (const [cmd, arg] of through) send(cmd, arg);
  assert.deepEqual(
    got.map(([cmd, arg]) => (arg === undefined ? [cmd] : [cmd, arg])),
    through,
  );
  assert.equal(said().length, 3);
});

/** Menu commands that act in every window, each with what it does there. */
const ALWAYS: Record<string, string> = {
  about: 'opens its page',
  settings: 'opens or closes its page',
  shortcuts: 'opens its page',
  logout: 'opens Accounts & billing',
  'new-chat': 'opens a new chat',
  'new-standalone': 'opens a new chat',
  'temporary-chat': 'opens a new chat, or says why it cannot',
  'quick-chat': 'shows or hides Quick Chat',
  'open-folder': 'asks for a folder',
  'copy-cwd': 'copies the folder, a new chat’s too',
  'close-tab': 'closes the window when no tab has the focus',
  'paste-plain': 'pastes where the caret is, as Paste does',
  'toggle-bottom-panel': 'the terminal shows under any page',
  'open-terminal': 'as set at first, the terminal shows under any page',
  'command-menu': 'opens the palette',
  search: 'opens the palette',
  'search-files': 'opens the palette',
  'toggle-activity': 'goes to the sidebar first where there is none',
  'clear-unreads': 'nothing is unread after it',
  'toggle-private-details': 'a check mark',
  'font-reset': 'zooms',
  'font-increase': 'zooms',
  'font-decrease': 'zooms',
  'report-bug': 'opens the report',
};

test('every command of the app menu acts in every window or has a reason for the one where it cannot', () => {
  const menu = readFileSync('electron/app/menu.cjs', 'utf8');
  // main sends one item under its shortcut's name: the check sees that one
  const [, named, sent] = /const id = cmd === '([^']+)' \? '([^']+)' : cmd;/.exec(menu)!;
  const ids = [...menu.matchAll(/click: \(\) => (?:\([^)]*\), )?sendCmd\('([^']+)'\)/g)].map((m) => (m[1] === named ? sent : m[1]));
  assert.ok(ids.length > 25 && ids.includes(sent), 'the menu is read');
  // the emptiest window there is: no chat, no history, no tab; then a page that is no chat; then Settings
  const reason = (id: string) =>
    ['home', 'scheduled', 'settings'].map((name) => (set({ route: { name } }), commandBlocked(id, HOME))).find(Boolean) ?? null;
  const known = (id: string) => SHORTCUT_ACTIONS.some((a) => a.id === id);
  for (const id of ids)
    if (Object.hasOwn(ALWAYS, id)) assert.equal(reason(id), null, `${id}: ${ALWAYS[id]}`);
    else assert.ok(reason(id), `${id}${known(id) ? '' : ' (no shortcut)'}: say why it can do nothing, or list it with what it always does`);
});
