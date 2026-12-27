// Fault hooks for the mobile full-stack rig: what the path between the phone and the relay can do (delay, bandwidth, stall, half-open, black hole), the account service (slow or failing token calls) and a clock a scenario can move.
import { mock } from 'node:test';
import WebSocket from 'ws';

/** The path between the phone and the relay: one pipe per direction, shared by every socket the phone opens. */
export type LinkState = {
  /** Round trip added to the path (half each way). */
  delayMs: number;
  /** Bytes per second each way; 0 is unlimited. */
  bytesPerSec: number;
  /** While set, nothing moves either way; what was sent waits in `held` and goes out, in order, on release. */
  stalled: boolean;
  held: (() => void)[];
  /** While set, a new socket never connects (a dial into a black hole): it hears nothing and ends only when its owner closes it. */
  blackholeNew: boolean;
  /** Messages of this type never reach the phone: a relay that does not send them yet. */
  hides: string | null;
  /** When each direction's pipe is free again (the bandwidth limit queues bytes behind the earlier ones). */
  freeAt: { in: number; out: number };
};
/** A call to the account service: how long it takes and how many next calls fail the way a lost network fails them. */
export type Gate = { delayMs: number; failNext: number; calls: number };

export const newLink = (): LinkState => ({
  delayMs: 0,
  bytesPerSec: 0,
  stalled: false,
  held: [],
  blackholeNew: false,
  hides: null,
  freeAt: { in: 0, out: 0 },
});
export const newGate = (): Gate => ({ delayMs: 0, failNext: 0, calls: 0 });

/** What the socket wrapper needs of a phone's test state. */
export type WireEnv = {
  link: LinkState;
  sockets: WebSocket[];
  silent: WeakSet<object>;
  sent: string[];
  dropAcks: boolean;
  acked: number[];
  bytes: { in: number; out: number };
  /** The close code of every socket that closed, in order (1006 when the path just ended). */
  closes: number[];
};

/** Runs one account-service call through its gate: the delay first, then a failure if one is due. */
export async function passGate(gate: Gate) {
  gate.calls++;
  if (gate.delayMs) await new Promise((r) => setTimeout(r, gate.delayMs));
  if (gate.failNext > 0) {
    gate.failNext--;
    throw new TypeError('Network request failed');
  }
}

/** Lets `deliver` happen after the path's turn: held while stalled, behind the bytes ahead of it, then one way's delay later. */
function carry(env: WireEnv, way: 'in' | 'out', size: number, deliver: () => void) {
  const link = env.link;
  const go = () => {
    if (link.stalled) return void link.held.push(go);
    const now = Date.now();
    const start = Math.max(now, link.freeAt[way]);
    link.freeAt[way] = start + (link.bytesPerSec ? (size / link.bytesPerSec) * 1000 : 0);
    const wait = link.freeAt[way] + link.delayMs / 2 - now;
    if (wait > 0) setTimeout(deliver, wait);
    else deliver();
  };
  go();
}

/** The socket of a dial that never completes: no byte leaves, none arrives, and it ends when its owner closes it. */
function blackHole(env: WireEnv): WebSocket {
  const hole: any = {
    readyState: 0,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: () => undefined,
    close() {
      if (hole.readyState === 3) return;
      hole.readyState = 3;
      setTimeout(() => hole.onclose?.({ code: 1006 }), 0);
    },
    terminate: () => hole.close(),
  };
  env.sockets.push(hole);
  return hole;
}

/** The phone's relay socket as the path leaves it: the real socket, with what goes either way passing through the link's faults. */
export function faultySocket(env: WireEnv, dial: () => WebSocket): WebSocket {
  if (env.link.blackholeNew) return blackHole(env);
  const ws = dial();
  const send = ws.send.bind(ws) as (...a: any[]) => void;
  ws.on('message', (data) => void (env.bytes.in += (data as Buffer).length));
  ws.on('close', (code) => void env.closes.push(code));
  // a half-open socket hears nothing: the handler the phone sets is not called while the path is dead
  const setHandler = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ws), 'onmessage')!.set!;
  Object.defineProperty(ws, 'onmessage', {
    configurable: true,
    set: (fn: (e: unknown) => void) =>
      setHandler.call(ws, (e: { data: unknown }) => {
        if (env.silent.has(ws) || (env.link.hides && JSON.parse(String(e.data)).t === env.link.hides)) return;
        carry(env, 'in', String(e.data).length, () => (env.silent.has(ws) ? undefined : fn(e)));
      }),
  });
  (ws as any).send = (data: string, ...rest: any[]) => {
    const m = JSON.parse(data);
    env.sent.push(m.t);
    if (env.silent.has(ws)) return undefined;
    if (m.t === 'ack') {
      if (env.dropAcks) return undefined;
      env.acked.push(m.ctr);
    }
    env.bytes.out += Buffer.byteLength(data);
    carry(env, 'out', Buffer.byteLength(data), () => {
      if (ws.readyState !== 1 || env.silent.has(ws)) return undefined;
      // a fuzz run counts the counters that really left the phone
      if (m.t === 'frame' && m.dir === 'p2m') (globalThis as any).__p2mCtrs?.push(m.ctr);
      return send(data, ...rest);
    });
    return undefined;
  };
  // a socket the test cuts (the OS killing the app, a lost network) may report a reset after its owner stopped listening
  ws.on('error', () => undefined);
  env.sockets.push(ws);
  return ws;
}

/** The hooks a phone exposes over its path. */
export function linkHooks(env: WireEnv) {
  const link = env.link;
  return {
    /** Round trip of the path; 0 clears it. */
    delay: (ms: number) => void (link.delayMs = ms),
    /** Bytes per second each way; 0 clears it. */
    bandwidth: (bytesPerSec: number) => void (link.bytesPerSec = bytesPerSec),
    /** Nothing moves either way until `release`; the sockets stay open on both ends. */
    stall: () => void (link.stalled = true),
    /** Lets what the stall held go, in order (each message still takes the path's delay and bandwidth). */
    release() {
      link.stalled = false;
      for (const go of link.held.splice(0)) go();
    },
    /** What the relay sends of this type is lost, as if it were too old to send it. */
    hide: (type: string | null) => void (link.hides = type),
    /** From now on a new socket never connects (until `false`); sockets already open are not touched. */
    blackholeNew: (on = true) => void (link.blackholeNew = on),
    /** Everything the path is doing now is dropped: the network is as it was. */
    clear() {
      link.delayMs = 0;
      link.bytesPerSec = 0;
      link.blackholeNew = false;
      this.release();
    },
  };
}

/**
 * A clock a scenario moves by hand: the process's timers and `Date` are replaced until `stop`, `tick` runs what is due and lets real sockets and promises settle between steps.
 * It is process-wide, so it suits a phone-only scenario or a pure module; the real relay and Mac share these timers and would stand still with them.
 */
export function fakeClock(
  apis: ('setTimeout' | 'setInterval' | 'Date')[] = ['setTimeout', 'setInterval', 'Date'],
  now = 1_800_000_000_000,
) {
  mock.timers.enable({ apis, now });
  return {
    async tick(ms: number) {
      mock.timers.tick(ms);
      await new Promise<void>((r) => setImmediate(r));
    },
    stop: () => mock.timers.reset(),
  };
}
