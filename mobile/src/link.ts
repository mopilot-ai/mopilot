// Runs the link reducer's effects with an injected transport, clock and one timer: at most one live socket, nothing from an older epoch counts, and a transport that throws or stalls cannot wedge it.
import {
  initialLinkModel,
  reduce,
  snapshotOf,
  type Halt,
  type LinkEffect,
  type LinkEvent,
  type LinkHello,
  type LinkModel,
  type LinkSnapshot,
  type NetType,
} from './linkReducer';

export interface LinkHooks {
  closed(code?: number): void;
  /** The relay sent something. */
  progress(event?: boolean): void;
  /** The relay is about to send something of this size. */
  incoming(bytes: number): void;
}
/** What a dial or a renewal rejects with when it knows more than "it failed". */
export interface LinkFailure {
  /** A relay refusal, as `RelayRefused` carries it. */
  refusal?: 'capacity' | 'account_limit' | 'disabled';
  closeCode?: number;
  halt?: Halt;
  /** The account service said 401. */
  unauthorized?: boolean;
}
export interface LinkTransport<S> {
  dial(epoch: number, signal: AbortSignal, hooks: LinkHooks): Promise<{ socket: S; hello: LinkHello }>;
  ping(socket: S): Promise<void>;
  close(socket: S, code: number, reason: string): void;
  renewToken(): Promise<{ expiresAt: number }>;
}
export interface LinkDeps<S> {
  transport: LinkTransport<S>;
  /** Never runs backwards and counts the time the phone slept (linkClock.ts); token expiries are in this time too. */
  now(): number;
  setTimer(fn: () => void, ms: number): () => void;
  random(): number;
  net(): NetType;
}
export type LinkInput = Extract<LinkEvent, { type: 'want' | 'foreground' | 'background' | 'network' | 'progress' | 'waiting' | 'acked' }>;
export interface Link<S> {
  event(e: LinkInput): void;
  snapshot(): LinkSnapshot;
  socket(): S | null;
  subscribe(fn: (s: LinkSnapshot) => void): () => void;
  onUp(fn: (hello: LinkHello) => void): () => void;
  onHalt(fn: (reason: Halt) => void): () => void;
  stop(): void;
}

interface Live<S> {
  epoch: number;
  socket: S;
}
/** The close code of each refusal, for a transport that is told the refusal alone. */
export const REFUSAL_CODE = { capacity: 4503, account_limit: 4429, disabled: 4423 } as const;
const failureOf = (error: unknown): LinkFailure => (typeof error === 'object' && error !== null ? (error as LinkFailure) : {});
/** A subscriber's mistake must not stop the link. */
const safely = (fn: () => void) => {
  try {
    fn();
  } catch {
    // the link goes on; the subscriber owns its own errors
  }
};

export function createLink<S>(deps: LinkDeps<S>): Link<S> {
  const { transport } = deps;
  let model: LinkModel = initialLinkModel(deps.now(), deps.net(), Math.floor(deps.random() * 2 ** 32));
  let snap = snapshotOf(model);
  let live: Live<S> | null = null;
  let cancelTimer: (() => void) | null = null;
  let stopped = false;
  const dials = new Map<number, AbortController>();
  const watchers = new Set<(s: LinkSnapshot) => void>();
  const ups = new Set<(hello: LinkHello) => void>();
  const halts = new Set<(reason: Halt) => void>();
  const queue: LinkEvent[] = [];
  let draining = false;

  const closeSocket = (socket: S, code: number, reason: string) => safely(() => transport.close(socket, code, reason));

  function run(effect: LinkEffect) {
    switch (effect.type) {
      case 'dial':
        return dial(effect.epoch);
      case 'cancelDial':
        // the reducer cancels only a dial it started, and a dial leaves this map only when its answer reaches the reducer
        (dials.get(effect.epoch) as AbortController).abort();
        return void dials.delete(effect.epoch);
      case 'ping': {
        const { epoch } = effect;
        // the reducer asks about its live socket only, and `live` is cleared only when the reducer's state says the socket is gone
        const { socket } = live as Live<S>;
        // a ping that cannot even be sent means the socket is gone
        return void (async () => transport.ping(socket))().then(
          () => send({ type: 'pong', epoch }),
          () => send({ type: 'closed', epoch }),
        );
      }
      case 'close': {
        const { socket } = live as Live<S>;
        live = null;
        return closeSocket(socket, effect.code, effect.reason);
      }
      case 'renewToken':
        return void (async () => transport.renewToken())().then(
          ({ expiresAt }) => send({ type: 'tokenRenewed', expiresAt }),
          (error) => send({ type: 'tokenFailed', unauthorized: failureOf(error).unauthorized === true }),
        );
      case 'wake': {
        cancelTimer?.();
        cancelTimer = deps.setTimer(
          () => {
            cancelTimer = null;
            send({ type: 'wake' });
          },
          Math.max(0, effect.at - deps.now()),
        );
        return;
      }
      case 'halt':
        return halts.forEach((fn) => safely(() => fn(effect.reason)));
    }
  }

  function dial(epoch: number) {
    const controller = new AbortController();
    dials.set(epoch, controller);
    const hooks: LinkHooks = {
      closed: (code) => send({ type: 'closed', epoch, code }),
      progress: (event = false) => {
        if (live?.epoch === epoch) send({ type: 'progress', event });
      },
      incoming: (bytes) => {
        if (live?.epoch === epoch) send({ type: 'incoming', bytes });
      },
    };
    (async () => transport.dial(epoch, controller.signal, hooks))().then(
      ({ socket, hello }) => {
        dials.delete(epoch);
        // every way the reducer drops a dial (restart, deadline, close, no network, stop) aborts it, so an answer that was not aborted is the current dial's
        if (controller.signal.aborted) return closeSocket(socket, 1000, 'dial cancelled');
        // recorded first: whoever hears the link come up (a subscriber that pings or reads the socket) finds it, and a dial the reducer
        // did not accept is closed by the check after the event
        live = { epoch, socket };
        send({ type: 'opened', epoch, hello });
        ups.forEach((fn) => safely(() => fn(hello)));
      },
      (error: unknown) => {
        dials.delete(epoch);
        if (controller.signal.aborted) return;
        const f = failureOf(error);
        send({
          type: 'dialFailed',
          epoch,
          refusalCode: f.refusal ? REFUSAL_CODE[f.refusal] : undefined,
          closeCode: f.closeCode,
          halt: f.halt,
        });
      },
    );
  }

  /** Events go through one queue, so an effect that calls back at once (a close that reports itself) is read after the batch it came from. */
  function send(event: LinkEvent) {
    if (stopped) return;
    queue.push(event);
    if (draining) return;
    draining = true;
    try {
      for (let e = queue.shift(); e; e = queue.shift()) {
        const result = reduce(model, e, deps.now());
        model = result.model;
        const was = snap;
        snap = snapshotOf(model);
        result.effects.forEach(run);
        // a socket the reducer let go of without asking for a close (the relay closed it, a ping could not be sent) is closed here too,
        // so a socket the link has given up on never stays open beside its replacement
        if (live && !(snap.state === 'up' && snap.epoch === live.epoch)) {
          const { socket } = live;
          live = null;
          closeSocket(socket, 1000, 'link dropped');
        }
        if (JSON.stringify(was) !== JSON.stringify(snap)) watchers.forEach((fn) => safely(() => fn(snap)));
      }
    } finally {
      draining = false;
    }
  }

  const add = <T>(set: Set<T>, fn: T) => {
    set.add(fn);
    return () => void set.delete(fn);
  };
  return {
    event: (e) => send(e),
    snapshot: () => snap,
    socket: () => live?.socket ?? null,
    subscribe: (fn) => add(watchers, fn),
    onUp: (fn) => add(ups, fn),
    onHalt: (fn) => add(halts, fn),
    stop() {
      if (stopped) return;
      stopped = true;
      cancelTimer?.();
      dials.forEach((controller) => controller.abort());
      dials.clear();
      if (live) closeSocket(live.socket, 1000, 'stopped');
      live = null;
      watchers.clear();
      ups.clear();
      halts.clear();
    },
  };
}
