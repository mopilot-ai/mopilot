// The phone's waiting messages kept on the device, sealed in the vault with the rest of its state: written one after another (the last state wins), read back once per start, and never overwritten before they were read.
import { restoreItems, savedItems, type QueuedSend } from './outbox';

type SavedOutbox = { user?: string; items?: unknown } | null;
/** The files that wait with a message, kept beside it on the device. */
type WaitingFiles = { prune(keep: (id: string) => boolean): Promise<unknown>; forgetUploads(): void };

export function createOutboxStore(o: {
  /** Where they are kept; without one they last as long as the app. */
  vault: () =>
    | { setOutbox(saved: { user: string; items: unknown[] } | null): Promise<unknown>; getOutbox(): Promise<SavedOutbox> }
    | undefined;
  user: () => string | undefined;
  pairIds: () => string[];
  items: () => QueuedSend[];
  restore: (items: QueuedSend[]) => void;
  clear: () => void;
  /** Where the messages' files are kept; none for messages that carry no files. */
  files?: () => WaitingFiles | null;
  /** The other end answers a repeated send id once however late it comes (a machine does). */
  repeats?: boolean;
}) {
  /** Whether the messages saved before the app closed have been read back; nothing is written over them before that. */
  let restored = false;
  let saving: Promise<unknown> = Promise.resolve();
  /** The last write failed: the device still holds older messages than the app does, so the next connection and the next change write again. */
  let dirty = false;
  /** Keeps the waiting messages on the device, one write after another; the last state wins. */
  function persist(items: QueuedSend[]) {
    if (!restored) return;
    const user = o.user();
    const saved = items.length && user ? { user, items: savedItems(items) } : null;
    saving = saving.then(async () => {
      try {
        await o.vault()?.setOutbox(saved);
        dirty = false;
        // Keep files that are still in the saved queue or were queued while writing or listing files.
        const written = new Set(saved ? items.map((item) => item.id) : []);
        await o.files?.()?.prune((id) => written.has(id) || o.items().some((item) => item.id === id));
      } catch {
        dirty = true;
      }
    });
  }
  return {
    persist,
    dirty: () => dirty,
    /** What was kept before the app closed is back in the queue: nothing goes out before that, or a later message would pass an earlier one. */
    restored: () => restored,
    /** Before a kept send leaves the phone, its in-flight state must survive a restart. */
    async readyToSend() {
      await saving;
      return !dirty;
    },
    /** An account with nothing to read back: what is typed from now on is kept. */
    markRestored() {
      restored = true;
    },
    /** Puts back what was typed before the app closed, for this account and the computers still paired; whatever cannot be read starts the queue empty. */
    async restore(userId: string) {
      let saved: SavedOutbox = null;
      try {
        saved = (await o.vault()?.getOutbox()) ?? null;
      } catch {
        // a vault that cannot say starts the queue empty
      }
      // a connection made meanwhile does not matter here, but an account that left does; start() reaches this once per successful start
      restored = true;
      o.restore(
        saved?.user === userId && o.user() === userId
          ? restoreItems(saved.items, { now: Date.now(), pairs: new Set(o.pairIds()), repeats: o.repeats })
          : [],
      );
      // what was left out (a removed computer, another account's) goes from the device too
      if (saved) persist(o.items());
    },
    /** Sign-out and sign-in: nothing waiting stays, in memory or on the device, whatever the queue held. */
    forget() {
      o.files?.()?.forgetUploads();
      o.clear();
      persist([]);
    },
  };
}
