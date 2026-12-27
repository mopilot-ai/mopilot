// The composer's plain paste: Command-Shift-V (Control-Shift-V elsewhere) and the Edit menu's Paste and Match Style insert the clipboard's text inline, whatever its size.
import { native } from './native';
import { plainPasteTooLong, tooLongToPasteMessage } from '../../shared/pastedText.mjs';
import { toast } from '../store/core';
import { shortcutLabel } from './platform';
import { cleanIncomingText } from './hiddenCharacterNotice';
import { dispatchComposerCommand } from './shortcutFocus';

/** True for Command-Shift-V (Control-Shift-V elsewhere), without Alt. */
export function isPlainPasteChord(
  e: {
    key: string;
    shiftKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
  },
  mac: boolean,
) {
  return e.key.toLowerCase() === 'v' && e.shiftKey && !e.altKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
}

/**
 * Read the clipboard's text and hand it, cleaned of hidden characters, to `insert`. Nothing is inserted when the clipboard
 * holds no text (the chord then does nothing, as a paste of an empty clipboard does), and a text too long for the box says so
 * and changes nothing; `canAttach`: whether the chat takes a file, which the message may then point to.
 */
export async function pastePlain(insert: (text: string) => void, canAttach: () => boolean = () => false) {
  const raw = await native.clipboard.readText();
  if (!raw) return;
  if (plainPasteTooLong(raw)) return void toast(tooLongToPasteMessage(raw, canAttach(), shortcutLabel('⌘V')), 'error');
  insert(cleanIncomingText(raw));
}

/** Edit → Paste and Match Style: the composer holding focus pastes plain text inline (its own listener); any other field pastes as itself. */
export function pasteMatchStyle() {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.isContentEditable && field.closest('[data-composer-chat]'))
    return dispatchComposerCommand('paste-plain');
  return native.clipboard.pasteMatchStyle();
}
