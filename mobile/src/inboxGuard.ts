// Bounds the phone's queue of unprocessed relay frames: past the cap a frame is left to the relay's redelivery (on the next socket) instead of ending the connection.

/** What to do with a frame: queue it, leave it to the relay (unacked, so it comes again after a reconnect), or give up because the relay would not resend it. */
export type Admission = 'keep' | 'leave' | 'lost';

/** The relay keeps at most 5000 frames per pair, so a whole backlog fits; the byte cap bounds memory when frames are large. */
export const INBOX_FRAMES = 5000;
export const INBOX_BYTES = 32 * 1024 * 1024;

/** What a queued frame holds, by its sealed box. */
export const frameSize = (frame: object) => {
  const box = (frame as { box?: unknown }).box;
  return typeof box === 'string' ? box.length : 0;
};

export function createInboxGuard(cap = INBOX_FRAMES, byteCap = INBOX_BYTES) {
  let full = false;
  let held = 0;
  return {
    /**
     * Once the queue is full, this frame and every later one on the socket are left unprocessed and unacked: keeping a later one would skip the
     * counters of the dropped ones. A pairing reply (counter 0) is never resent by the relay, so it always goes in; a relay that does not keep frames until
     * acked would not resend any of them, so there the overflow is final.
     */
    admit(queued: number, ctr: number, resends: () => boolean, size = 0): Admission {
      if (ctr === 0 || (!full && queued < cap && held + size <= byteCap)) {
        held += size;
        return 'keep';
      }
      if (full) return 'leave';
      full = true;
      return resends() ? 'leave' : 'lost';
    },
    /** A frame left the queue to be read. */
    taken(size: number) {
      held -= size;
    },
    /** Whether frames were left to the relay on this socket. */
    tripped: () => full,
    /** A new socket: the relay sends what was left, in order. What is still queued from the last one is read first and still counts. */
    reset() {
      full = false;
    },
    /** The queue was emptied. */
    clear() {
      full = false;
      held = 0;
    },
  };
}
