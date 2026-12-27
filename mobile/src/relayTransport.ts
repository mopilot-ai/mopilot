// The relay as the link's transport: a dial is the token, the socket and the relay's hello; a ping is a question the relay answers; a renewal is a new token on the open socket. What the relay client says of its socket goes to the dial that opened it.
import { relayAcks } from '../../shared/remote/ack.mjs';
import { RelayRefused, type RelayRefusal } from '../../shared/remote/relayRefusal.mjs';
import { REFUSAL_CODE, type LinkFailure, type LinkHooks, type LinkTransport } from './link';
import { ConnectionCancelled, isFinal } from './linkErrors';

export interface RelaySocket {
  connect(url: string, token: string): Promise<unknown>;
  request(m: { t: string }): Promise<unknown>;
  authenticate(token: string): Promise<unknown>;
  drop(code: number, reason: string): void;
}
export interface RelayTokens {
  relayToken(force?: boolean): Promise<string>;
  relayExpiresAt(): number;
}

/** The relay will not take the token it was shown (expired by its clock, or the device was revoked): the next dial asks the account service for a new one, which knows. */
const TOKEN_REFUSED = new Set([4401, 4403]);

/** A failure as the link reads it: a refusal, a close code, or an end. The error itself, with its words for the person, stays with `lastError`. */
function failure(error: unknown, closeCode?: number): Error & LinkFailure {
  const refusal = error instanceof RelayRefused ? error.refusal : undefined;
  const final = isFinal(error);
  return Object.assign(new Error(error instanceof Error ? error.message : 'Connection failed'), {
    refusal,
    closeCode,
    unauthorized: final,
    halt: final ? ('unauthorized' as const) : undefined,
  });
}

/**
 * A ping the relay answers at once, with no token to mint (a slow token on a weak network is not a dead socket). A relay that predates
 * `ping` answers with an error, which is still an answer. A socket that is gone rejects; an answer that is late says nothing either way
 * (the link has its own deadline, and frames may still be arriving), so it never settles.
 */
export function pingRelay(request: (m: { t: string }) => Promise<unknown>): Promise<void> {
  return request({ t: 'ping' }).then(
    () => undefined,
    (error: unknown) => {
      const text = error instanceof Error ? error.message : '';
      if (/^relay: /.test(text)) return undefined;
      if (/timed out$/.test(text)) return new Promise<void>(() => undefined);
      throw error;
    },
  );
}

export function createRelayTransport(o: {
  url: string;
  relay: () => RelaySocket;
  auth: () => RelayTokens;
  opening?: () => void;
  /** This phone is about to let its socket go, and why. */
  closing?: (reason: string) => void;
}) {
  type Dial = { epoch: number; hooks: LinkHooks; open: boolean; closed: { code: number | undefined; refusal: RelayRefusal | null } | null };
  let current: Dial | null = null;
  let last: unknown = null;
  let failures = 0;
  let freshToken = false;

  /** Token, socket, hello; `mine` hears of a socket that closes before it is up. */
  async function open(mine: Dial, signal: AbortSignal) {
    const token = await o.auth().relayToken(freshToken);
    if (signal.aborted) throw new ConnectionCancelled();
    freshToken = false;
    current = mine;
    // the link gave this dial up (the network changed, its deadline ran out): the socket being opened goes with it
    const stop = () => {
      if (current !== mine) return;
      current = null;
      o.relay().drop(1000, 'dial cancelled');
    };
    signal.addEventListener('abort', stop);
    try {
      o.opening?.();
      const hello = await o.relay().connect(o.url, token);
      // a socket can close in the same batch that brought its hello, before this line runs
      if (mine.closed) throw mine.closed.refusal ? new RelayRefused(mine.closed.refusal) : new Error('relay connection closed');
      mine.open = true;
      return hello;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  const transport: LinkTransport<number> = {
    async dial(epoch, signal, hooks) {
      const mine: Dial = { epoch, hooks, open: false, closed: null };
      try {
        const info = await open(mine, signal);
        last = null;
        const expiresAt = o.auth().relayExpiresAt();
        return { socket: epoch, hello: { acks: relayAcks(info), tokenExpiresAt: expiresAt > 0 ? expiresAt : null, info } };
      } catch (error) {
        if (!signal.aborted) {
          last = error;
          failures++;
        }
        throw failure(error, mine.closed?.code);
      }
    },
    ping: () => pingRelay((m) => o.relay().request(m)),
    close(socket, code, reason) {
      if (current?.epoch !== socket) return;
      current = null;
      o.closing?.(reason);
      o.relay().drop(code, reason);
    },
    async renewToken() {
      const asked = current;
      try {
        const token = await o.auth().relayToken(true);
        // the socket it was for is gone: the next one opened with its own token, maybe of another sign-in
        if (current !== asked) throw new ConnectionCancelled();
        await o.relay().authenticate(token);
        return { expiresAt: o.auth().relayExpiresAt() };
      } catch (error) {
        const failed = failure(error);
        // the words for the person, when this ends the link; any other failed renewal is tried again in silence
        if (failed.unauthorized) last = error;
        throw failed;
      }
    },
  };
  return {
    transport,
    /** The relay client's `onHeard`; `event`: a word about a computer, not an answer or a frame. */
    heard: (event: boolean) => current?.hooks.progress(event),
    /** The relay client's `onIncoming`. */
    incoming: (bytes: number) => current?.hooks.incoming(bytes),
    /** The relay client's `onClose`: the socket is gone, by the relay, the network or a write that failed. */
    closed(refusal?: RelayRefusal | null, code?: number) {
      const dial = current;
      if (!dial) return;
      const at = refusal ? REFUSAL_CODE[refusal] : code;
      if (at !== undefined && TOKEN_REFUSED.has(at)) freshToken = true;
      if (!dial.open) {
        dial.closed = { code: at, refusal: refusal ?? null };
        return;
      }
      current = null;
      last = refusal ? new RelayRefused(refusal) : new Error('Relay disconnected');
      dial.hooks.closed(at);
    },
    /** Lets the socket go so the next one brings what the relay still holds for this phone. */
    restart(reason: string) {
      const dial = current;
      if (!dial?.open) return;
      current = null;
      o.closing?.(reason);
      o.relay().drop(1000, reason);
      dial.hooks.closed();
    },
    /** Why the last dial or socket failed, in the words a person reads; null once a dial has come up. */
    lastError: (): unknown => last,
    /** How many dials have failed since the start, so a caller can tell a failure after its own tap from an older one. */
    failures: () => failures,
    /** The relay's refusal while it holds. */
    refusal: (): RelayRefusal | null => (last instanceof RelayRefused ? last.refusal : null),
  };
}
