// The phone's Host lane as one relay socket on one link: dialled when a Host is used, dialled again at once when it is lost, let go when nothing has used it for a while.
import { createPhoneRelay } from '../../../shared/remote/phoneRelay.mjs';
import { createLink } from '../link';
import type { NetType } from '../linkTypes';
import { createRelayTransport, type RelayTokens } from '../relayTransport';

/** Why the sessions on a lane that closed or went silent end. */
export const LANE_LOST = 'The relay connection was lost.';
/** The lane is let go this long after the last session, request and watching screen. */
export const IDLE_MS = 30_000;
/** A connect gives up this long after the call; the link goes on dialling. */
export const CONNECT_MS = 15_000;
/** The link's reason to be connected. */
const REASON = 'hosts';

/** What the phone's Host sessions say they are doing on the lane. */
export interface LaneUse {
  /** Sessions open or opening. */
  sessions: number;
  /** Requests a Host owes an answer to. */
  owed: number;
  /** Screens that read the Hosts now and then. */
  watchers: number;
}

export interface HostLaneDeps {
  /** The lane's address, with `?as=hostlink`. */
  url: string;
  // biome-ignore lint/suspicious/noExplicitAny: the platform's WebSocket, typed by createPhoneRelay's own contract
  open: (url: string, token: string) => any;
  auth: RelayTokens;
  /** The relay's frames and events, which the sessions read. */
  onFrame: (frame: unknown) => void;
  onEvent: (event: unknown) => void;
  /** The relay had nobody to pass a frame of this pair on to: its Host is not connected. */
  onAbsent: (pair: string) => void;
  /** The socket went away without being let go of: every session on it is over. */
  onLost: () => void;
  /** The lane was let go of because nothing used it: the sessions left on it, which nothing follows, are over. */
  onIdle: () => void;
  /** The link's clock (linkClock.ts). */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => () => void;
  random?: () => number;
  idleMs?: number;
}

const realTimer = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms);
  // a pending deadline must not keep a process alive; React Native timers have no unref
  (timer as { unref?: () => void }).unref?.();
  return () => clearTimeout(timer);
};

export type HostLane = ReturnType<typeof createHostLane>;

export function createHostLane(o: HostLaneDeps) {
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? realTimer;
  const idleMs = o.idleMs ?? IDLE_MS;
  let net: NetType = 'unknown';
  let front = true;
  let wanted = false;
  let wasUp = false;
  /** The relay refused this account or its sign-in: the lane is dialled again when the person comes back to the app, not by every use. */
  let halted = false;
  /** Counts the times the lane was let go of, so a wait for it can tell that its lane is gone. */
  let retired = 0;
  let use: LaneUse = { sessions: 0, owed: 0, watchers: 0 };
  /** The lane's own requests (`host.register`, `host.revoke`), which a Host does not owe. */
  let own = 0;
  let owing = false;
  let cancelIdle: (() => void) | null = null;
  const waiters = new Set<() => void>();

  const relay = createPhoneRelay({
    open: o.open,
    now,
    // the relay passes a Host's frames on or refuses them, and acknowledges none
    receipts: false,
    onRefused: (pair, code) => void (code === 'peer_offline' && o.onAbsent(pair)),
    onFrame: o.onFrame,
    onEvent: o.onEvent,
    onHeard: (kind: unknown) => transport.heard(kind === 'event'),
    onIncoming: (bytes: number) => transport.incoming(bytes),
    onClose: (refusal?: Parameters<typeof transport.closed>[0], code?: number) => transport.closed(refusal, code),
  });
  const transport = createRelayTransport({ url: o.url, relay: () => relay, auth: () => o.auth });
  const link = createLink<number>({ transport: transport.transport, now, setTimer, random: o.random ?? Math.random, net: () => net });

  const isUp = () => link.snapshot().state === 'up' && relay.connected();
  const busy = () => use.sessions + use.owed + use.watchers + own > 0;

  /** After anything that changes what the lane is used for: the link is told whether a Host owes an answer, and the idle clock runs or not. */
  function settle() {
    if (!wanted) return;
    const owes = use.owed + own > 0;
    if (owes !== owing) {
      owing = owes;
      link.event({ type: 'waiting', on: owes, queuedBytes: 0 });
    }
    if (busy()) {
      cancelIdle?.();
      cancelIdle = null;
    } else if (!cancelIdle) {
      // any use before then stops this clock
      cancelIdle = setTimer(() => {
        cancelIdle = null;
        drop();
        o.onIdle();
      }, idleMs);
    }
  }

  /** The lane is not wanted any more: the socket closes, and a connect that was waiting for it ends. */
  function drop() {
    // a socket closed on purpose is not a loss: the sessions on it are the caller's to end
    wasUp = false;
    wanted = false;
    owing = false;
    retired++;
    cancelIdle?.();
    cancelIdle = null;
    // the link's change ends a connect that waits (its subscriber below sees that the lane was let go of)
    link.event({ type: 'want', reason: REASON, on: false });
    // what was sealed for the sessions that are over is not written on the next socket
    relay.close();
  }

  link.subscribe((s) => {
    const up = s.state === 'up';
    if (wasUp && !up) {
      // the frames of sessions that end now must not go out on the next socket: it starts every session again
      relay.close();
      o.onLost();
    }
    wasUp = up;
    for (const check of [...waiters]) check();
  });
  link.onHalt(() => {
    halted = true;
    for (const check of [...waiters]) check();
  });

  const failure = () => transport.lastError() ?? new Error('relay connection failed');

  /** Wants the lane and resolves when it is up; rejects when a dial that began after the call failed or the limit passed, while the link goes on trying. */
  function connect(): Promise<void> {
    if (halted) return Promise.reject(failure());
    const tries = transport.failures();
    const owner = retired;
    wanted = true;
    cancelIdle?.();
    cancelIdle = null;
    link.event({ type: 'want', reason: REASON, on: true, urgent: !front });
    settle();
    return new Promise((resolve, reject) => {
      const finish = (error: unknown) => {
        waiters.delete(check);
        stop();
        if (error === undefined) resolve();
        else reject(error);
      };
      const check = () => {
        const { state, cause } = link.snapshot();
        if (retired !== owner) finish(new Error(LANE_LOST));
        else if (isUp()) finish(undefined);
        else if (halted || transport.failures() > tries) finish(failure());
        // the relay refused and the link holds off: that answer is known now, not after the hold
        else if (state === 'down' && (cause === 'refused' || cause === 'busy') && transport.lastError()) finish(failure());
      };
      // a socket that never says hello makes no failure of its own: the call has its own limit
      const stop = setTimer(() => finish(failure()), CONNECT_MS);
      waiters.add(check);
      check();
    });
  }

  return {
    connect,
    async request(m: Parameters<typeof relay.request>[0]) {
      own++;
      settle();
      try {
        // a lane that was let go of opens again for this request (a revoke after a long wait)
        if (!isUp()) await connect();
        return await relay.request(m);
      } finally {
        own--;
        settle();
      }
    },
    send: (f: Parameters<typeof relay.send>[0]) => relay.send(f),
    /** Lets the lane go: no socket, nothing wanted, and a connect that waits ends. The next use begins anew, for another account too. */
    close() {
      drop();
      halted = false;
    },
    connected: isUp,
    /** What the sessions are doing now. */
    use(next: LaneUse) {
      use = next;
      settle();
    },
    returned(awayMs: number) {
      front = true;
      halted = false;
      link.event({ type: 'foreground', awayMs });
    },
    left() {
      front = false;
      link.event({ type: 'background' });
    },
    network(next: NetType) {
      net = next;
      link.event({ type: 'network', net: next });
    },
    link,
  };
}
