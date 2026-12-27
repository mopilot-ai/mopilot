// Let xterm retain shell input while a terminal shortcut (clear, split, close or focus a pane) runs through its owning desktop shortcut.
import { resolveShortcut, SHORTCUT_ACTIONS, effectiveBindings, type Keybindings } from '../../shared/shortcuts.mjs';
import { comboFromEvent, toAccelerator, nativeShortcutAccelerator } from '../../shared/shortcutKeys.mjs';

/** `run` gets the terminal action's id; false keeps the key from the shell. An action this terminal has no use for (`handles`) stays the shell's key. */
export function terminalShortcut(
  event: KeyboardEvent,
  bindings: Keybindings,
  run: (id: string) => void,
  platform: string,
  handles: (id: string) => boolean = () => true,
) {
  if (event.type !== 'keydown' || event.isComposing) return true;
  const combo = comboFromEvent(event, platform === 'darwin');
  const action = combo && nativeShortcutAccelerator(combo, platform) && resolveShortcut(combo, bindings, 'terminal', platform);
  if (!action || action.scope !== 'terminal' || !handles(action.id)) return true;
  event.preventDefault();
  event.stopPropagation();
  // A native menu binding (Cmd+K) already sends the contextual command; do not clear twice.
  // Find is never the menu's: off macOS its Ctrl+Shift+F is also Full view's key, which no menu item carries
  const menuOwns =
    action.id !== 'terminal-find' &&
    SHORTCUT_ACTIONS.some((a) => a.menu && effectiveBindings(a, bindings, platform).includes(combo) && toAccelerator(combo));
  if (!menuOwns && (!event.repeat || action.repeat)) run(action.id);
  return false;
}
