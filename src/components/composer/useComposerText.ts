// Targeted text delivery tracks the exact React commit that accepted it, even if saving then retires the composer.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { focusComposer, receiveComposerText } from '../../lib/composerEvents';
import { withQueued } from '../../lib/queued';
import { withQuote } from '../../../shared/quotedReply.mjs';
import type { Attachment } from '../../store/types';
import { useStore } from '../../store/core';
import { isFocusedPane } from '../../store/split';

type Receipt = { threadId: string | null; committed: boolean; toEnd?: boolean };
export function useComposerText(
  threadId: string | null,
  inPane: boolean,
  setText: Dispatch<SetStateAction<string>>,
  setAttachments: Dispatch<SetStateAction<Attachment[]>>,
  input: RefObject<{ focus(): void; value?: string; setSelectionRange?(start: number, end: number): void } | null>,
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
  // only a Reply's quote (flag chat.replyToMessage) asks for this: it goes ahead of what is typed, so the caret goes after everything
  useLayoutEffect(() => {
    const box = input.current;
    if (!receipt?.toEnd || receipt.threadId !== threadId || box?.value === undefined) return;
    receipt.toEnd = false;
    box.focus();
    box.setSelectionRange?.(box.value.length, box.value.length);
  }, [receipt, threadId, input]);
  useEffect(() => {
    const focus = (event: Event) => focusComposer(event, threadId, main, () => input.current?.focus());
    const insert = (event: Event) =>
      receiveComposerText(event, threadId, main, (text, more, prepend, quote) => {
        const next = { threadId, committed: false, toEnd: !!quote };
        setReceipt(next);
        setText((before) =>
          quote
            ? withQuote(before, text)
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
