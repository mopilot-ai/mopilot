// A chat this phone has just started: its first message stands at the top like any message sent, nothing is offered above it, and once the computer has it on record the phone's own copy is not drawn again.
import { useLayoutEffect, useMemo, useRef } from 'react';
import { FOLLOW_ROWS } from '../presentation/follow';
import { type FirstMessage, matched, type RowLike } from '../presentation/sentMessages';

// what is known of each first message, for as long as the app keeps it
/** Its record was among the rows. */
const recorded = new WeakSet<FirstMessage>();
/** Its chat was opened. */
const opened = new WeakSet<FirstMessage>();
/** It waited in the phone's outbox when its chat was opened (a start on a machine). It may be changed or taken back there. */
const waited = new WeakSet<FirstMessage>();

const among = (first: FirstMessage, rows: RowLike[]) => matched([{ ...first, base: 0 }], rows)[0] !== undefined;

/**
 * The first message as a chat that opens needs it: until the computer's record of it was seen. A chat that grew past what an opening reads would show it above rows it does not belong to.
 * One that waited in the outbox stands there with a bubble of its own; it is needed once, for the moment between the machine's yes and its record.
 */
export const unrecorded = (first: FirstMessage | undefined) => (first && (recorded.has(first) || waited.has(first)) ? undefined : first);

/**
 * Whether the chat begins with the rows it shows, so nothing is earlier: they start with the message it was started with, or that is still on its way. The computer's answer does not
 * say so, and asking waits for the end of the turn. `paged`: rows were read above the first answer; the row over them stays then (`was`: the answer of the draw before), or they would move.
 */
export function beginsHere(first: FirstMessage | undefined, rows: RowLike[], paged: boolean, was: boolean): boolean {
  if (!first) return false;
  if (!recorded.has(first) && among(first, rows)) recorded.add(first);
  if (!recorded.has(first)) return !paged && rows.length < FOLLOW_ROWS;
  return among(first, rows.slice(0, 1)) && (was || !paged);
}

/** `stand` puts a message at the top (absent where the older scroll runs): called once for a chat, so one that is opened again opens at its end. `queued`: the phone's outbox for it. Returns `beginsHere`. */
export function useStartedChat(o: {
  first: FirstMessage | undefined;
  rows: RowLike[];
  paged: boolean;
  queued: { id: string }[];
  stand?: (id: string, nativeId?: string) => void;
}): boolean {
  const { first, rows, paged } = o;
  const was = useRef(false);
  const here = useMemo(() => beginsHere(first, rows, paged, was.current), [first, rows, paged]);
  was.current = here;
  const latest = useRef(o);
  latest.current = o;
  useLayoutEffect(() => {
    if (!first || opened.has(first)) return;
    opened.add(first);
    if (latest.current.queued.some((item) => item.id === first.id)) waited.add(first);
    latest.current.stand?.(first.id, first.nativeId);
  }, [first]);
  return here;
}
