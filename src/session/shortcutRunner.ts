// The window's shortcut dispatcher, offered to surfaces that run an app action by id (the command palette) so they call the handler the menus and keys call.
/** Set while the shortcut hook (appShortcuts.ts) is mounted; runs the action on the focused chat. */
export const shortcutRunner: { current: ((id: string) => unknown) | null } = { current: null };
