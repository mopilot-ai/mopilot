// Targeted text delivery tracks the exact React commit that accepted it, even if saving then retires the composer.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { focusComposer, receiveComposerText, withChip } from '../../lib/composerEvents';
import { withQueued } from '../../lib/queued';
import { withQuote } from '../../../shared/quotedReply.mjs';
import type { Attachment } from '../../store/types';
import { useStore } from '../../store/core';
import { isFocusedPane } from '../../store/split';

/** `tail`: the caret goes this many characters from the end once the text is drawn; unset, it is the composer's own affair. */
type Receipt = { threadId: string | null; committed: boolean; tail?: number };
export function useComposerText(
  threadId: string | null,
  inPane: boolean,
  setText: Dispatch<SetStateAction<string>>,
  setAttachments: Dispatch<SetStateAction<Attachment[]>>,
  input: RefObject<{ focus(): void; value?: string; caret?: number | null; setSelectionRange?(start: number, end: number): void } | null>,
) {
  // the focused pane's composer: untargeted commands, inserts and shortcuts reach it alone
  const main = useStore((s) => !inPane && isFocusedPane(s, threadId));
  // a side chat's composer takes the keyboard as it opens; a pane's only while it is the focused one
  const focusable = useRef(false);
  focusable.current = inPane || main;
  const takesFocus = useCallback(() => focusable.current, []);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  useLayoutEffect(() => {
    if (receipt && receipt.threadId === threadId) receipt.committed = true;
  }, [receipt, threadId]);
  // a Reply's quote (flag chat.replyToMessage) goes ahead of what is typed, with the caret after everything; a chip goes in at the caret, which follows it
  useLayoutEffect(() => {
    const box = input.current;
    if (receipt?.tail === undefined || receipt.threadId !== threadId || box?.value === undefined) return;
    const at = box.value.length - receipt.tail;
    receipt.tail = undefined;
    // past the space that was there already, so the next word does not join the chip
    const caret = box.value[at] === ' ' ? at + 1 : at;
    box.focus();
    box.setSelectionRange?.(caret, caret);
  }, [receipt, threadId, input]);
  useEffect(() => {
    const focus = (event: Event) => focusComposer(event, threadId, main, () => input.current?.focus());
    const insert = (event: Event) =>
      receiveComposerText(event, threadId, main, (text, more, prepend, as) => {
        const box = input.current;
        // in a composer the user left for a field or another pane, a chip goes after everything, as dictated words do
        const tail = as === 'chip' && box?.value && box.caret != null ? box.value.length - box.caret : 0;
        const next: Receipt = { threadId, committed: false, ...(as && { tail }) };
        setReceipt(next);
        setText((before) =>
          as === 'quote'
            ? withQuote(before, text)
            : as === 'chip'
              ? withChip(before, text, tail)
              : prepend
                ? withQueued(before, [], { text, attachments: [] }).text
                : (before ? before + (before.endsWith('\n') ? '' : '\n') : '') + text,
        );
        if (more.length) setAttachments((before) => (prepend ? [...more, ...before] : [...before, ...more]));
        input.current?.focus();
        return next;
      });
    window.addEventListener('focus-composer', focus);
    window.addEventListener('composer-insert', insert);
    return () => {
      window.removeEventListener('focus-composer', focus);
      window.removeEventListener('composer-insert', insert);
    };
  }, [threadId, main, setText, setAttachments, input]);
  return { main, takesFocus };
}
