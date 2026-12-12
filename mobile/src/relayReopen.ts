// Replacing a relay socket under an online pair without the phone noticing: what a close or a silent socket is answered with. The reopen reads the relay's hello (a computer that went away meanwhile ends the quiet path) and sends what a lost socket left queued; a socket that keeps closing falls to the visible connection-lost path.
import { joinedPeer } from './presence';
import { Unreachable } from './reconnect';

/** More quiet reopens than this within the window are a relay that accepts and drops: the loss is shown. */
export const MAX_QUIET_REOPENS = 3;
export const QUIET_WINDOW_MS = 60_000;

export function createRelayReopen(o: {
  /** The pair that is online and in use; null when the phone is not online, or is waiting for a computer. */
  pair: () => string | null;
  generation: () => number;
  /** Opens a fresh relay socket for the connection `owner` and answers the relay's hello. */
  connect: (owner: number) => Promise<unknown>;
  /** Starts reading presence across a connect. */
  begin: () => void;
  /** Applies the relay's hello to presence: answers the computer's state. */
  hello: (hello: unknown, pair: string) => string | undefined;
  /** Sends what waits for the pair. */
  flush: (pair: string) => void;
  now?: () => number;
}) {
  const now = o.now ?? Date.now;
  let reopens: number[] = [];
  return {
    /** A socket closed: whether it is reopened quietly (an online pair that is not closing over and over). */
    quietClose(): boolean {
      if (!o.pair()) return false;
      const at = now();
      reopens = reopens.filter((t) => at - t < QUIET_WINDOW_MS);
      if (reopens.length >= MAX_QUIET_REOPENS) return false;
      reopens.push(at);
      return true;
    },
    async reopen(owner: number) {
      const pair = o.pair();
      if (pair) o.begin();
      const hello = await o.connect(owner);
      if (pair && owner === o.generation()) {
        const state = o.hello(hello, pair);
        // a pair the relay no longer lists was removed while the socket was down: its old presence is not an answer
        if (!joinedPeer(hello, pair) || state !== 'online') throw new Unreachable('Computer is offline');
        o.flush(pair);
      }
      return hello;
    },
  };
}
