// Text arriving in the composer input other than by typing or a small paste: a plain paste (⌘⇧V or the Edit menu's) and a drop from another app, each cleaned of hidden characters and inserted as a small paste is.
import { useEffect, useEffectEvent, useRef, type DragEvent, type RefObject } from 'react';
import { cleanIncomingText } from '../../lib/hiddenCharacterNotice';
import { noteIgnored } from '../../lib/ignored';
import { pastePlain } from '../../lib/plainPaste';
import { ownsComposerCommand } from '../../lib/shortcutFocus';

/**
 * @param el the input
 * @param disabled whether the composer is busy and takes no edit
 * @param insert puts text where the caret is, as a small paste does
 * @param canAttach whether the chat takes a file, which a too long plain paste may point to
 */
export function useComposerIncoming(
  el: RefObject<HTMLElement | null>,
  disabled: boolean,
  insert: (el: HTMLElement | null, text: string) => void,
  canAttach?: () => boolean,
) {
  const dragFromHere = useRef(false);
  /** The plain paste: the clipboard's text goes in whole, as text, whatever its size. */
  const pasteHere = () =>
    void pastePlain((text) => insert(el.current, text), canAttach).catch((error) => noteIgnored('paste as plain text', error));
  const fromMenu = useEffectEvent((event: Event) => {
    if (!disabled && ownsComposerCommand(event, el.current)) pasteHere();
  });
  useEffect(() => {
    const receive = (event: Event) => fromMenu(event);
    window.addEventListener('paste-plain', receive);
    return () => window.removeEventListener('paste-plain', receive);
  }, []);
  return {
    /** ⌘⇧V: nothing when the composer is busy. */
    pasteHere: () => !disabled && pasteHere(),
    onDragStart: () => (dragFromHere.current = true),
    onDragEnd: () => (dragFromHere.current = false),
    onDrop: (e: DragEvent<HTMLElement>) => {
      // text dragged in from another app; a drag that started here keeps doing nothing
      const own = dragFromHere.current;
      dragFromHere.current = false;
      if (disabled || own || e.dataTransfer.files.length) return;
      const text = e.dataTransfer.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      const at = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (at) {
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(at);
      }
      insert(el.current, cleanIncomingText(text));
    },
  };
}
