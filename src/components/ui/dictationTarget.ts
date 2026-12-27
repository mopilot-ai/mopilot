// Where dictated text lands: at the composer's caret (the end when the caret is elsewhere), spaced from the words
// around it as typed words are; Chinese, Japanese and Korean text joins its neighbours without spaces.
import type { ComposerInputElement } from '../composer/ComposerInput';
import type { Swap } from './dictationWords';

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const OPENS = /[\s([{"'“‘]$/;
const CLOSES = /^[\s)\]}.,;:!?"'”’…]/;

/** `text` as it goes between `before` and `after`, with the spaces typed words would have. */
export function spaced(before: string, text: string, after: string): string {
  const words = text.trim();
  if (!words) return '';
  const lead = before && !OPENS.test(before) && !(CJK.test(before.at(-1)!) || CJK.test(words[0])) ? ' ' : '';
  const trail = after && !CLOSES.test(after) && !(CJK.test(after[0]) || CJK.test(words.at(-1)!)) ? ' ' : '';
  return lead + words + trail;
}

/**
 * Puts dictated `text` into the composer at its caret. Without the editor, or while the user works somewhere else (another
 * pane's composer, a field), `append` adds it to the draft's end without taking the focus back. Answers how to put other
 * words in their place, which holds only while the draft is exactly as the dictation left it and is always one edit of
 * the editor, so Undo brings the words back.
 */
export function dictateInto(
  el: ComposerInputElement | null,
  text: string,
  append: (update: (draft: string) => string) => void,
): Swap | undefined {
  const elsewhere = (editor: ComposerInputElement) => {
    const active = document.activeElement;
    return !!active && active !== document.body && !(editor.closest('.composer') ?? editor).contains(active);
  };
  if (!el || elsewhere(el)) {
    let made: { before: string; after: string } | null = null;
    append((draft) => {
      made = { before: draft, after: draft + spaced(draft, text, '') };
      return made.after;
    });
    if (!el) return;
    // only ever as the editor's own edit, so that Undo has the words as said: back in this box and nothing touched,
    // else they stay
    return (next) => {
      if (el.isConnected && el.value === made?.after && !elsewhere(el))
        el.replaceRange(made.before.length, made.after.length, spaced(made.before, next, ''));
    };
  }
  const selection = window.getSelection();
  const value = el.value;
  const at = selection?.rangeCount && el.contains(selection.anchorNode) ? el.selectionStart : value.length;
  const before = value.slice(0, at);
  const after = value.slice(at);
  const insert = spaced(before, text, after);
  if (!insert) return;
  el.replaceRange(at, at, insert);
  el.setCaretAfter(el.value, at + insert.length);
  const left = el.value;
  return (next) => {
    // edited, sent or gone to another chat: the draft differs; working elsewhere: the focus stays there
    if (!el.isConnected || el.value !== left || elsewhere(el)) return;
    el.replaceRange(at, at + insert.length, spaced(before, next, after));
  };
}
