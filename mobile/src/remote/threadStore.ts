// The followed thread held outside React state, so a streamed delta wakes only what reads the rows: the chat screen's shell reads a few facts of it (`useThreadMeta`) and redraws when one changes.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Thread } from '../presentation/thread';
import { moveIn, notesIn, runningIn, standsIn, type Move } from './useChatControls';

/** The thread the follow accepted, the transcript it belongs to and the transport link it was read over. */
export type Accepted<L = unknown> = { owner: string; value: Thread; link: L };

export interface ThreadStore<L = unknown> {
  get(): Accepted<L> | null;
  set(next: Accepted<L> | null): void;
  subscribe(listener: () => void): () => void;
}

export function createThreadStore<L = unknown>(): ThreadStore<L> {
  let current: Accepted<L> | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next) {
      if (Object.is(next, current)) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** What the store holds for this transcript and link: `thread` only over the link it was read on and while the computer is reachable, `viewThread` whatever the link. */
export function viewOf<L>(accepted: Accepted<L> | null, owner: string, link: L, offline: boolean) {
  const own = accepted?.owner === owner ? accepted : null;
  return { thread: !offline && own?.link === link ? own.value : null, viewThread: own?.value ?? null };
}

/**
 * The thread and the rows it shows, redrawn for every accepted change: for the list, which draws the rows. It follows the store with plain state, not
 * `useSyncExternalStore`: a store change commits on the sync lane, ahead of the default-lane updates the same read makes to the rows paged above
 * (`earlier.reread`), and the list would draw the new snapshot over the old rows for a frame. As state it joins the same batch.
 */
export function useThreadView<L>(store: ThreadStore<L>, owner: string, link: L, offline: boolean) {
  const [accepted, setAccepted] = useState(store.get);
  useEffect(() => {
    // a change between this render and the subscription is not lost
    setAccepted(store.get());
    return store.subscribe(() => setAccepted(store.get()));
  }, [store]);
  return viewOf(accepted, owner, link, offline);
}

/** The facts of the thread the screen around the list needs; none of them changes with a streamed delta. */
export type ThreadMeta = {
  loaded: boolean;
  displayed: boolean;
  status: string | undefined;
  cards: unknown;
  notes: number;
  /** a held or settling agent move, and whether a turn is under way */
  move: Move;
  running: boolean;
  /** the mode it runs in, Plan, its turn and another app at work in it, in one: what was read of its permission may be old when this changes */
  stands: string;
  /** how many rows the Mac's thread holds: a new step changes it, a word does not */
  steps: number;
};

const same = (a: ThreadMeta, b: ThreadMeta) => (Object.keys(a) as (keyof ThreadMeta)[]).every((key) => Object.is(a[key], b[key]));

/** The meta of the thread: the same object until a field of it changes, so `useSyncExternalStore` leaves the screen alone for a delta. */
export function useThreadMeta<L>(store: ThreadStore<L>, owner: string, link: L, offline: boolean): ThreadMeta {
  const kept = useRef<{ accepted: Accepted<L> | null; owner: string; link: L; offline: boolean; meta: ThreadMeta } | null>(null);
  const snapshot = (): ThreadMeta => {
    const accepted = store.get();
    const k = kept.current;
    if (k && k.accepted === accepted && k.owner === owner && k.link === link && k.offline === offline) return k.meta;
    const { thread, viewThread } = viewOf(accepted, owner, link, offline);
    const next: ThreadMeta = {
      loaded: thread !== null,
      displayed: viewThread !== null,
      status: thread?.session.turnStatus as string | undefined,
      // as last read, also over a gap: an answer being made stays with its card, whose buttons are off until the computer is back
      cards: viewThread?.session.cards,
      notes: notesIn(thread),
      move: moveIn(thread),
      running: runningIn(thread),
      stands: standsIn(thread),
      steps: (viewThread?.items.length ?? 0) + (viewThread?.history.length ?? 0),
    };
    const meta = k && same(k.meta, next) ? k.meta : next;
    kept.current = { accepted, owner, link, offline, meta };
    return meta;
  };
  return useSyncExternalStore(store.subscribe, snapshot);
}
