// The window's shortcut dispatcher, offered to surfaces that run an app action by id (the command palette) so they call the handler the menus and keys call.
import { t } from '../lib/i18n';

/** Why a chat's own action can't run with no chat open. */
export const NO_CHAT = t('Open a chat first');

/**
 * Set while the shortcut hook (appShortcuts.ts) is mounted: `current` runs the action on the focused chat, and `blocked` says why it
 * can do nothing there now (commandBlocked.ts).
 */
export const shortcutRunner: { current: ((id: string) => unknown) | null; blocked: ((id: string) => string | null) | null } = {
  current: null,
  blocked: null,
};
