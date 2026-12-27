// "Add to chat" on lines selected in a file: whether the pane's chat can take them, the bar at the selection, and the lines its draft quotes.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../../store/core';
import { newChatHostPick } from '../../../store/projects';
import { useChatMachine } from '../../../lib/chatMachine';
import { quoteAttachment } from '../../../lib/annotations';
import { cancelOnEscape } from '../../../lib/focus';
import { attachToComposer } from '../../../session/composerAttach';
import { SelectionPopover } from '../../thread/SelectionPopover';
import type { FileQuoteText } from '../../../../shared/fileQuotes.mjs';

export type SelectedLines = Omit<FileQuoteText, 'path'> & { rect: DOMRect };
/** A quote of the draft as a viewer marks it: its lines when taken, and the text that finds them now. */
export type QuotedRange = { text: string; startLine: number; endLine: number };

/**
 * Whether the chat a pane belongs to (null: the new-chat composer) can quote a file of `machineId` (null: this Mac):
 * only a file of the machine the chat runs on. `chatId` undefined: the view belongs to no chat.
 */
export function useCanQuote(chatId: string | null | undefined, machineId: string | null) {
  const { machine, pending } = useChatMachine(chatId ?? null);
  const newChatMachine = useStore((s) => !chatId && !!newChatHostPick(s));
  return chatId !== undefined && !pending && !newChatMachine && (machine?.id ?? null) === machineId;
}

/** The lines of a file the chat's draft quotes: the marks in a viewer, gone with the chip and on send. */
export function useQuotedRanges(chatId: string | null | undefined, path: string): QuotedRange[] {
  const attachments = useStore((s) => (chatId === undefined ? undefined : s.drafts[chatId ?? 'home']?.attachments));
  return useMemo(
    () =>
      (attachments ?? []).flatMap((a) =>
        a.quote?.path === path ? [{ text: a.text!, startLine: a.quote.startLine, endLine: a.quote.endLine }] : [],
      ),
    [attachments, path],
  );
}

/** No composer for the chat on screen (it is gone, read only, or cannot take input): nothing is offered. */
const composerShown = (chatId: string | null) =>
  [...document.querySelectorAll('[data-composer-chat]')].some((el) => el.getAttribute('data-composer-chat') === (chatId ?? ''));

export function QuoteSelection({
  hostRef,
  chatId,
  path,
  read,
  onAdded,
}: {
  hostRef: RefObject<HTMLElement | null>;
  chatId: string | null;
  path: string;
  /** the lines selected in the view, null for no selection worth quoting */
  read: () => SelectedLines | null;
  /** clears a selection the view draws itself */
  onAdded?: () => void;
}) {
  const [selected, setSelected] = useState<SelectedLines | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const latest = useRef({ read, chatId });
  latest.current = { read, chatId };
  useEffect(() => {
    let pressing = false;
    const update = () => {
      const host = hostRef.current;
      const inside = !pressing && !!host?.contains(window.getSelection()?.anchorNode ?? null);
      const next = inside && composerShown(latest.current.chatId) ? latest.current.read() : null;
      setSelected((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    const down = (e: Event) => {
      if (bar.current?.contains(e.target as Node)) return;
      pressing = true;
      setSelected(null);
    };
    const up = () => {
      pressing = false;
      update();
    };
    const key = (e: KeyboardEvent) => {
      // with the bar up, Escape puts it away; it must not also hide the side pane
      if (bar.current) cancelOnEscape(e, () => setSelected(null));
    };
    const events: [EventTarget, string, EventListener, boolean?][] = [
      [document, 'selectionchange', update],
      [window, 'pointerdown', down],
      [window, 'pointerup', up],
      [window, 'pointercancel', up],
      [window, 'keydown', key as EventListener, true],
      [window, 'scroll', update, true],
      [window, 'resize', update],
    ];
    for (const [target, type, listener, capture] of events) target.addEventListener(type, listener, capture);
    // the text under a selection is drawn again without the selection changing: a file read anew, an edit, a scrolled editor
    const redrawn = new MutationObserver(update);
    redrawn.observe(hostRef.current!, { childList: true, subtree: true, characterData: true });
    return () => {
      redrawn.disconnect();
      for (const [target, type, listener, capture] of events) target.removeEventListener(type, listener, capture);
    };
  }, [hostRef]);
  if (!selected) return null;
  const add = () => {
    const { rect: _rect, ...lines } = selected;
    attachToComposer(chatId, quoteAttachment({ ...lines, path }), { focus: false });
    onAdded?.();
    window.getSelection()?.removeAllRanges();
    setSelected(null);
  };
  return createPortal(
    <SelectionPopover rect={selected.rect} containerRef={hostRef} surfaceRef={bar}>
      <div className="selection-toolbar-bar" role="group" aria-label="Selected lines actions" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" onClick={add}>
          Add to chat
        </button>
      </div>
    </SelectionPopover>,
    document.body,
  );
}
