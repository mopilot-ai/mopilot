// Reply to a whole message (flag `chat.replyToMessage`): its words go into the chat's composer as a quote under who said them ("> " lines, as a phone's Reply sends them, so every harness takes them as text), and a quote in a sent message jumps to what it was taken from.
import { useEffect } from 'react';
import { dispatchComposerFocus, dispatchComposerQuote } from '../lib/composerEvents';
import { get, setDraft, toast } from '../store/core';
import type { TurnState } from '../store/types';
import { navigationItems } from './threadNavigation';
import { labelAt } from './transcript';
import { recordedSource, rememberQuoteSource } from './quoteSources';
import { asQuoted, attributed, findQuoted, ownWords, withQuote } from '../../shared/quotedReply.mjs';

/** The message replied to: the person's own, by its navigation entry, or the reply that ends a turn. */
export type ReplySource = { role: 'you'; entry: string } | { role: 'agent'; turnId: string };

/** What ran the turn at `index` of the loaded ones, so a chat that switched harness names the one that said it. */
function agentAt(threadId: string, index: number) {
  const s = get();
  return labelAt(threadId, s.segments?.[threadId], s.runtime?.[threadId]?.turnsAbove)(index);
}

export function replyToMessage(threadId: string, message: string, source: ReplySource) {
  const own = ownWords(message);
  if (!own.trim()) return;
  const turns = get().runtime?.[threadId]?.turns ?? [];
  const turn = source.role === 'agent' ? turns.findIndex((t) => t.id === source.turnId) : -1;
  const words = attributed(source.role === 'you' ? 'You' : agentAt(threadId, Math.max(0, turn)), own);
  // a turn's reply is reached through its last prompt's entry
  const entry = source.role === 'you' ? source.entry : navigationItems(turns.slice(turn, turn + 1)).at(-1)?.id;
  if (entry && (source.role === 'you' || turn >= 0)) {
    const entries = navigationItems(turns);
    // the very last entry, and the last whose id outlives a reload
    const after = [entries.at(-1)?.id, entries.findLast((e) => e.canBookmark)?.id].filter((id) => id !== undefined);
    rememberQuoteSource(threadId, { words: asQuoted(words), source: entry, after });
  }
  if (dispatchComposerQuote(window, threadId, words)) return dispatchComposerFocus(window, threadId);
  // no composer of this chat is on screen: the quote waits in its saved draft
  const draft = get().drafts[threadId];
  setDraft(threadId, { ...draft, attachments: draft?.attachments ?? [], text: withQuote(draft?.text ?? '', words) });
}

const JUMP = 'transcript-quote-jump';
type Jump = { threadId: string; from: string; quote: string };

/** Asks the chat's transcript to go to what `quote`, in the message of navigation entry `from`, was taken from. */
export const jumpToQuoted = (detail: Jump) => window.dispatchEvent(new CustomEvent(JUMP, { detail }));

/**
 * The navigation entry a quote was taken from, among those before the quoting message's own: the one recorded when Reply made it,
 * else (a phone's quote, or one made on another computer) the one its words are found in. Null when none loaded is it.
 */
export function quotedEntry(threadId: string, turns: TurnState[], from: string, quote: string): string | null {
  const entries = navigationItems(turns);
  const at = entries.findIndex((entry) => entry.id === from);
  const earlier = entries.slice(0, Math.max(0, at));
  const recorded = recordedSource(
    threadId,
    quote,
    entries.map((entry) => entry.id),
    from,
  );
  if (recorded !== null) return earlier.some((entry) => entry.id === recorded) ? recorded : null;
  const said = earlier.flatMap((entry) => [
    { id: entry.id, text: entry.find.said, role: 'you' },
    ...entry.find.replies.map((text) => ({ id: entry.id, text, role: 'agent' })),
  ]);
  const found = findQuoted(said, quote, [...new Set(turns.map((_, index) => agentAt(threadId, index)))]);
  return found < 0 ? null : said[found].id;
}

/** The transcript's side of a quote's jump. */
export function useQuoteJumps(threadId: string, turns: TurnState[], navigateTo: (id: string) => void) {
  useEffect(() => {
    const jump = (event: Event) => {
      const asked = (event as CustomEvent<Jump>).detail;
      if (asked.threadId !== threadId) return;
      const entry = quotedEntry(threadId, turns, asked.from, asked.quote);
      if (entry) navigateTo(entry);
      else toast("Couldn't find the quoted message.");
    };
    window.addEventListener(JUMP, jump);
    return () => window.removeEventListener(JUMP, jump);
  }, [threadId, turns, navigateTo]);
}
