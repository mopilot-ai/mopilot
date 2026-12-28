// The command palette's actions: every app action of the shortcut catalog plus the open chat's own actions and the theme, each calling the handler the menus and keys call. One list, so a surface never carries a second copy of an action.
import { SHORTCUT_ACTIONS } from '../../shared/shortcuts.mjs';
import { get, setPrefs } from '../store/core';
import { compactThread } from '../store/actions';
import { openChatPicker } from '../store/chats';
import { showInFinder } from './open';
import { copyChatLink } from './copyChatLink';
import { forkChat, moveBlocked, regenerateChatTitle, regenerateTitleBlocked } from './chatMenuActions';
import { openMoveChat } from '../store/moveChat';
import { NO_CHAT, shortcutRunner } from './shortcutRunner';

export interface PaletteAction {
  id: string;
  title: string;
  /** the palette's section heading */
  section: 'Chat' | 'App' | 'Appearance';
  /** the shortcut whose binding is shown beside the row */
  shortcutId?: string;
  /** why the action can't run now, in a few words; the row is dimmed and does nothing */
  unavailable: string | null;
  /** the action acts on the open chat: the palette lists it without one only after '>' */
  needsChat: boolean;
  run: () => unknown;
}

/** What the catalog reads of the window: the open chat (null at home) and the facts only it can say. */
export interface ActionContext {
  chatId: string | null;
  pinned: boolean;
  /** this Mac's folder of the chat, '' when it has none here (a machine's) */
  folder: string;
  /** why the chat can't compact now (useCompact's compactBlocked), null when it can */
  compactBlocked: string | null;
}

/**
 * The app actions the palette leaves out: ones that only act inside a browser page or a terminal, the numbered chat keys,
 * the palette itself, and the two that close what has the focus: with the palette open that is not the tab the person
 * means, and "Close current tab or window" would close the window.
 */
const LEFT_OUT = /^(chat|recent)-\d$|^command-menu$|^close-(tab|other-tabs)$/;
const BUILT_IN = new Set(['pin', 'rename', 'archive', 'mark-unread', 'model-picker']);

/** Runs the app action `id` on the focused chat, as its key does. */
const runApp = (id: string) => () => shortcutRunner.current?.(id);

/** The open chat's actions, in the chat menu's order; with no chat open each is dimmed. */
function chatActions(c: ActionContext): PaletteAction[] {
  const id = c.chatId;
  const row = (
    rowId: string,
    title: string,
    run: (chatId: string) => unknown,
    o: { shortcutId?: string; blocked?: string | null } = {},
  ) => ({
    id: rowId,
    title,
    section: 'Chat' as const,
    shortcutId: o.shortcutId,
    unavailable: id ? (o.blocked ?? null) : NO_CHAT,
    needsChat: true,
    run: () => id && run(id),
  });
  return [
    row('chat-pin', c.pinned ? 'Unpin chat' : 'Pin chat', () => shortcutRunner.current?.('pin'), { shortcutId: 'pin' }),
    row('chat-rename', 'Rename chat', () => shortcutRunner.current?.('rename'), { shortcutId: 'rename' }),
    row('chat-archive', 'Archive chat', () => shortcutRunner.current?.('archive'), { shortcutId: 'archive' }),
    row('chat-fork', 'Fork chat', forkChat),
    row('chat-move', 'Move to project…', openMoveChat, { blocked: id ? moveBlocked(id) : null }),
    row('chat-unread', 'Mark chat as unread', () => shortcutRunner.current?.('mark-unread'), { shortcutId: 'mark-unread' }),
    row('chat-link', 'Copy chat link', copyChatLink),
    row('chat-title', 'Regenerate chat title', (chat) => regenerateChatTitle(chat), { blocked: id ? regenerateTitleBlocked(id) : null }),
    row('chat-agent', 'Switch agent', (chat) => openChatPicker(chat, { harness: true })),
    row('chat-model', 'Change model or effort', (chat) => openChatPicker(chat), { shortcutId: 'model-picker' }),
    row('chat-compact', 'Compact chat', (chat) => compactThread(chat), { blocked: c.compactBlocked }),
    row('chat-folder', 'Open chat folder', () => showInFinder(c.folder), {
      blocked: c.folder ? null : 'No folder on this Mac',
    }),
  ];
}

/** Every action the palette offers, chat rows first. */
export function paletteActions(c: ActionContext): PaletteAction[] {
  const chat = chatActions(c);
  const app: PaletteAction[] = SHORTCUT_ACTIONS.filter(
    (a) => a.scope !== 'browser' && a.scope !== 'terminal' && !LEFT_OUT.test(a.id) && !BUILT_IN.has(a.id),
  ).map((a) => ({
    id: `app-${a.id}`,
    title: a.title,
    section: 'App',
    shortcutId: a.id,
    unavailable: shortcutRunner.blocked ? shortcutRunner.blocked(a.id) : a.scope === 'chat' && !c.chatId ? NO_CHAT : null,
    needsChat: a.scope === 'chat',
    run: runApp(a.id),
  }));
  const themes: PaletteAction[] = (['system', 'light', 'dark'] as const).map((theme) => ({
    id: `theme-${theme}`,
    title: `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`,
    section: 'Appearance',
    unavailable: null,
    needsChat: false,
    run: () => setPrefs({ theme }),
  }));
  const hidden = get().prefs.hidePrivateDetails;
  const privacy: PaletteAction = {
    id: 'private-details',
    title: hidden ? 'Show private details' : 'Hide private details',
    section: 'Appearance',
    unavailable: null,
    needsChat: false,
    run: () => setPrefs({ hidePrivateDetails: !hidden }),
  };
  return [...chat, ...app, ...themes, privacy];
}

/** Whether a row matches what was typed after '>' or in the field: every word of the query is in its title. */
export function actionMatches(title: string, query: string): boolean {
  const t = title.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => t.includes(w));
}
