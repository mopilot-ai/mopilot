// Window events that focus a composer or add a selection to its draft, targeted at a chat.

import { flushSync } from 'react-dom';
import { annotationAttachment, selectionAttachment } from './annotations';
import type { Attachment } from '../../shared/model/store';
import { cleanIncomingText } from './hiddenCharacterNotice';

interface ComposerSelection {
  threadId: string;
  text: string;
  comment?: string;
  handled?: boolean;
  refused?: boolean;
  attachment?: Attachment;
  focus?: boolean;
}

/**
 * Untargeted shortcuts focus the main composer, the focused pane's (`main`); targeted events can focus a side chat or
 * a pane that isn't focused.
 */
export function focusComposer(event: Event, threadId: string | null, main: boolean, focus: () => void) {
  const target = (event as CustomEvent<{ threadId: string }>).detail?.threadId;
  if (target ? target === threadId : main) focus();
}

/** Commit or retain a selection before acknowledging delivery, so disposal cannot discard an accepted edit. */
export function receiveComposerSelection(
  event: Event,
  threadId: string | null,
  actions: {
    appendSelection(attachment: Attachment): { committed: boolean; refused?: boolean };
    focus(): void;
    current(): boolean;
    retainSelection(attachment: Attachment): void;
  },
) {
  const detail = (event as CustomEvent<ComposerSelection>).detail;
  if (detail.threadId !== threadId || detail.handled) return;
  // quoted text is someone else's words: hidden characters never ride along into the draft
  const given = detail.attachment;
  const cleaned = given?.text === undefined ? undefined : cleanIncomingText(given.text);
  // the same object when nothing hidden went, so a caller's identity check still holds
  const quoted = given && cleaned !== given.text ? { ...given, text: cleaned } : given;
  const text = quoted ? detail.text : cleanIncomingText(detail.text);
  const attachment =
    quoted ?? (detail.comment === undefined ? selectionAttachment(text) : annotationAttachment(text, undefined, detail.comment));
  let receipt: { committed: boolean; refused?: boolean };
  flushSync(() => {
    receipt = actions.appendSelection(attachment);
  });
  if (receipt!.refused) {
    detail.refused = true;
    detail.handled = true;
    return;
  }
  const current = actions.current();
  if (!receipt!.committed) actions.retainSelection(attachment);
  detail.handled = true;
  if (current && detail.focus !== false) actions.focus();
}

/** False means no composer received it; a refusal must never trigger the unmounted-composer fallback. */
export function dispatchComposerSelection(target: EventTarget, threadId: string, text: string): boolean | 'refused' {
  const detail: ComposerSelection = { threadId, text, handled: false };
  target.dispatchEvent(new CustomEvent('composer-add-selection', { detail }));
  return detail.refused ? 'refused' : !!detail.handled;
}

export function dispatchComposerFocus(target: EventTarget, threadId: string) {
  target.dispatchEvent(new CustomEvent('focus-composer', { detail: { threadId } }));
}

/**
 * Put text (and attachments) in a chat's composer when it is on screen (appending by default; queued edits prepend). False means
 * no composer took it, so the chat's stored draft must.
 */
export function dispatchComposerText(
  target: EventTarget,
  threadId: string | null,
  text: string,
  attachments: unknown[] = [],
  prepend = false,
): boolean {
  const detail = { threadId, text, attachments, prepend, handled: false };
  target.dispatchEvent(new CustomEvent('composer-insert', { detail }));
  return detail.handled;
}

/** Quote a message in a chat's composer, after the quotes already there and ahead of what is typed. False: no composer took it. */
export function dispatchComposerQuote(target: EventTarget, threadId: string, words: string): boolean {
  const detail = { threadId, text: words, quote: true, handled: false };
  target.dispatchEvent(new CustomEvent('composer-insert', { detail }));
  return detail.handled;
}

/** `text` with a reference chip's token in it, `tail` characters from its end, and a space on each side. */
export function withChip(text: string, token: string, tail = 0) {
  const at = Math.max(0, text.length - tail);
  const before = text.slice(0, at);
  const after = text.slice(at);
  return `${before}${!before || /\s$/.test(before) ? '' : ' '}${token}${/^\s/.test(after) ? '' : ' '}${after}`;
}

/** Put a reference chip in a chat's composer (null: the new chat's), where its caret is. False: no composer took it. */
export function dispatchComposerChip(target: EventTarget, threadId: string | null, token: string): boolean {
  const detail = { threadId, text: token, chip: true, handled: false };
  target.dispatchEvent(new CustomEvent('composer-insert', { detail }));
  return detail.handled;
}

/** Commit accepted chat-targeted input before acknowledgement, so unmount cannot discard queued React updates. */
export function receiveComposerText(
  event: Event,
  threadId: string | null,
  main: boolean,
  insert: (text: string, attachments: Attachment[], prepend: boolean, as?: 'quote' | 'chip') => { committed: boolean },
) {
  const detail = (event as CustomEvent).detail as
    | string
    | {
        threadId: string;
        text: string;
        attachments?: Attachment[];
        prepend?: boolean;
        quote?: boolean;
        chip?: boolean;
        handled?: boolean;
      };
  // an untargeted insert (a starter prompt, a plugin's) goes to the focused pane's composer alone
  if (typeof detail === 'string') {
    if (main) insert(detail, [], false);
    return;
  }
  if (detail.threadId !== threadId) return;
  let receipt: { committed: boolean };
  flushSync(() => {
    const as = detail.quote ? 'quote' : detail.chip ? 'chip' : null;
    receipt = insert(detail.text, detail.attachments ?? [], !!detail.prepend, ...(as ? ([as] as const) : []));
  });
  if (receipt!.committed) detail.handled = true;
}
