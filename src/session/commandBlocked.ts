// Why an app command can do nothing in this window now, in a few words: the command palette dims its row with it, and a press in the app's menu says it.
import { SHORTCUT_ACTIONS } from '../../shared/shortcuts.mjs';
import { chatOnPage } from '../lib/chatViews';
import { besideWhileDocked } from '../lib/docked';
import { t } from '../lib/i18n';
import { canReopenTab } from '../store/closedPaneTabs';
import { get, toast } from '../store/core';
import { focusedChat, hasSidePane, laneRoute, sidePaneOpen } from '../store/split';
import type { AppState } from '../../shared/model/window';
import { nextAttention } from './sentGo';
import { NO_CHAT } from './shortcutRunner';

/** What a command would act on: the chat in focus (null at home), and the chats the sidebar lists, in its order. */
interface CommandTarget {
  chatId: string | null;
  ids: string[];
}
type Rule = (s: AppState, at: CommandTarget) => string | null;

/** A chat is on screen and has the focus: Settings covers the split panes. */
const chat: Rule = (s) => (laneRoute(s) === 'thread' ? null : NO_CHAT);
/** The side pane stands beside a chat or a new chat only: on any other page its tab would open unseen. */
const sidePane: Rule = (s) => (hasSidePane(s) ? null : NO_CHAT);
const split: Rule = (s) => (s.split.panes.length && s.route.name !== 'settings' ? null : t('No split view is open'));
/** With the side pane's tabs in use, the same command steps through those. */
const otherChat: Rule = (s, { chatId, ids }) =>
  ids.some((id) => id !== chatId) || (sidePaneOpen(s) && s.paneTabs.length > 1) ? null : t('No other chat');

/** The commands that depend on what the window shows; one that always acts has no rule. */
const RULES: Readonly<Record<string, Rule>> = {
  back: (s) => (s.back.length ? null : t('Nothing to go back to')),
  forward: (s) => (s.forward.length ? null : t('Nothing to go forward to')),
  'prev-chat': otherChat,
  'next-chat': otherChat,
  'next-attention': (s, { ids }) => (nextAttention(ids, s, focusedChat(s)) ? null : t('No other chat needs attention')),
  // a file with the focus is searched instead (appShortcuts.ts), and a bot's or MoMo's page has a chat to search too
  'find-in-chat': (s, at) => (document.activeElement?.closest('.file-view') || chatOnPage() ? null : chat(s, at)),
  'toggle-summary': chat,
  'toggle-sidebar': (s) => (s.route.name === 'settings' ? t('Not available in Settings') : null),
  'open-browser-tab': sidePane,
  'open-changes': sidePane,
  'toggle-changes': sidePane,
  'toggle-files': sidePane,
  'toggle-workspace': sidePane,
  'open-terminal': (s, at) => (s.prefs.defaultTerminal === 'right' ? sidePane(s, at) : null),
  'cycle-layout': (s, at) => sidePane(s, at) ?? (s.diffPanel.open || s.paneTabs.length ? null : t('No tab is open')),
  'full-view': (s) => (sidePaneOpen(s) ? null : t('No tab is open')),
  'reopen-tab': (s, at) => sidePane(s, at) ?? (canReopenTab() ? null : t('No closed tab to reopen')),
  'next-pane': split,
  'prev-pane': split,
  'close-split': (s, at) => split(s, at) ?? (s.split.focus === 'primary' ? t('Click the pane you want to close') : null),
};

/** Why the command can do nothing for `at` in this window, or null when it acts. */
export function commandBlocked(id: string, at: CommandTarget): string | null {
  if (besideWhileDocked(id)) return t('Not while a chat is using your computer');
  if (Object.hasOwn(RULES, id)) return RULES[id](get(), at);
  const scope = SHORTCUT_ACTIONS.find((a) => a.id === id)?.scope;
  if (scope === 'chat') return at.chatId ? null : NO_CHAT;
  // a chat's box answers these, and a page without one has nobody to (lib/shortcutFocus.ts dispatchComposerCommand)
  if (scope === 'composer') return document.querySelector('[data-composer-chat]') ? null : NO_CHAT;
  return null;
}

/**
 * Whether a key does nothing either: where its command has nothing to act on, it would still change what nobody sees, such as a side
 * pane the page has no place for or the sidebar behind Settings. A key stays quiet; a press in the app's menu says why (sayWhyNot).
 */
export const keyRefused = (id: string, at: CommandTarget): boolean => Object.hasOwn(RULES, id) && RULES[id](get(), at) !== null;

/**
 * `handle` for what main sends: a press in the app's menu that can do nothing says why. A key names its combo and stays quiet, and a
 * command that brings something along (a link to open) goes straight through. A key that had to bring a hidden window up says why too:
 * main sends it without its combo ('reveal'), and the window would come up with nothing to see.
 */
export const sayWhyNot = (handle: (cmd: string, arg?: unknown) => unknown, at: () => CommandTarget) => (cmd: string, arg?: unknown) => {
  const plain = arg === undefined || arg === 'reveal';
  const pressed = cmd === 'shortcut' ? (arg as { id?: string; combo?: string } | null) : { id: plain ? cmd : undefined };
  const why = pressed?.id && !pressed.combo ? commandBlocked(pressed.id, at()) : null;
  return why ? toast(why) : handle(cmd, arg);
};
