// Phone relay client: authenticated socket, frames kept until the relay answers them, and retired-socket guards. A frame handed over stays in `unacked` until the relay answers ack or duplicate, across sockets: a socket that drops or closes rejects nothing, and the next hello that says the relay acks writes the unanswered frames again in the order they were handed over (counter order) inside a window. Only close() ends them. A socket the relay closes with one of its refusals (relayRefusal.mjs: at capacity, the account's device limit, switched off) fails the connect with RelayRefused and tells onClose which. When the relay's hello says it keeps frames until acked, `acker` sends the receipts (shared/remote/ack.mjs).
import { ReceiptAcker, relayAcks } from './ack.mjs';
import { RelayRefused, refusalOf } from './relayRefusal.mjs';

/** Frames handed over and not yet answered, and their bytes: `room` waits for space before a counter is spent. */
export const MAX_UNACKED_FRAMES = 64;
export const MAX_UNACKED_BYTES = 8 * 1024 * 1024;
/** After a drop, the frames written again and not yet answered: the oldest 4, or 1 MB, so a slow link never uploads the whole bound again per false drop. */
const WINDOW_FRAMES = 4;
const WINDOW_BYTES = 1024 * 1024;
/** What a frame ends with when its sender no longer waits for it. */
const GIVEN_UP = 'request expired before it was sent';
const REFUSALS = [
  'bad_message',
  'bad_frame',
  'unknown_pair',
  'bad_dir',
  'mailbox_full',
  'forbidden',
  'pair_exists',
  'pair_limit',
  'pair_expired',
  'already_joined',
  'expired',
  'taken',
  'peer_offline',
];

/** The relay's refusal code when it is one the phone knows, else a plain error. @param {any} msg */
const refusalCode = (msg) => (typeof msg.code === 'string' && REFUSALS.includes(msg.code) ? msg.code : 'error');

/** @param {{ open: (url: string, token: string) => any, timeoutMs?: number, receipts?: boolean, onRefused?: (pair: string, code: string) => void, onFrame: (frame: any) => void, onEvent: (event: any) => void, onClose: (refusal?: import('./relayRefusal.mjs').RelayRefusal | null, code?: number) => void, onHeard?: (kind: unknown) => void, onIncoming?: (bytes: number) => void, onHeld?: (oldestBytes: number | null) => void, onAcked?: (bytes: number, ms: number) => void, now?: () => number }} o `receipts: false` is for the Host lane, whose frames the relay passes on or refuses (`onRefused`: the pair and the code) and never acknowledges: a frame is over once it is written, so none is kept or written again; `onClose` is told the relay's refusal when the socket was closed with one, and the close code; `onHeard` is told of every message the relay sent on the live socket and its kind (a frame, an event, an answer: all show the socket alive), but the answer to a ping, which is told by the request that asked; `onIncoming` is told the size of a large message the relay is about to write (relay/src/connection.mjs), so the silence until the whole of it has come is not taken for a dead socket; `onHeld` is told the size of the oldest frame the relay has not answered each time that frame changes, null when none is left; `onAcked` is told a frame's size and the time its bytes had for the way out: from its write, or from the answer before it when that came later */
export function createPhoneRelay(o) {
  /** @type {any} */
  let socket = null;
  let generation = 0,
    sequence = 0,
    handed = 0;
  /** Requests the relay answers by id (auth, join, ...): they belong to one socket, so a drop fails them. */
  const pending = new Map();
  /** Frames handed over and not yet answered, by key; they belong to the connection's owner, so a drop keeps them. @type {Map<string, any>} */
  const unacked = new Map();
  /** The frames not yet written on the live socket, in counter order. @type {any[]} */
  let queue = [];
  let heldBytes = 0,
    flying = 0,
    flyingBytes = 0;
  const now = o.now ?? Date.now;
  let answeredAt = Number.NEGATIVE_INFINITY;
  /** The frame `onHeld` was told of last. @type {any} */
  let oldest = null;
  /** Frames leave in the order they were handed over, so the first one held is the one everything behind it waits for. */
  function noteHeld() {
    const first = unacked.values().next().value ?? null;
    if (first === oldest) return;
    oldest = first;
    o.onHeld?.(first && first.bytes);
  }
  /** @type {Array<() => void>} */
  let roomWaiters = [];
  /** @type {(() => void) | null} */
  let connecting = null;
  const timeoutMs = o.timeoutMs ?? 15000;
  let acks = false;
  /** Set by close() until the next connect(): a retired relay fails sends at once so a frame sealed for the old identity never reaches the next one. */
  let closed = false;
  const acker = new ReceiptAcker({
    enabled: () => acks && !!socket,
    send: (m) => {
      try {
        socket.send(JSON.stringify(m));
        return true;
      } catch {
        return false;
      }
    },
  });
  /** A socket still connecting is not open (it throws on send): nothing is written to it. */
  const live = () => socket !== null && !connecting;
  /**
   * Lets go of the socket. `all` is the identity close (sign-out, pair removed): every frame fails. Otherwise (a drop, a close by the relay, a
   * failed dial) the frames stay and are written again on the next socket.
   */
  function release(all, code, reason) {
    generation++;
    acks = false;
    if (connecting) {
      const cancel = connecting;
      connecting = null;
      cancel();
    }
    const old = socket;
    socket = null;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('relay disconnected'));
    }
    pending.clear();
    flying = flyingBytes = 0;
    for (const e of unacked.values()) e.flying = false;
    if (all) {
      closed = true;
      const gone = [...unacked.values()];
      unacked.clear();
      queue = [];
      heldBytes = 0;
      for (const e of gone) e.reject(new Error('relay disconnected'));
      freed();
      noteHeld();
    }
    if (old) code === undefined ? old.close() : old.close(code, reason);
  }
  const freed = () => {
    const waiting = roomWaiters;
    roomWaiters = [];
    for (const wake of waiting) wake();
  };
  /** Nothing more is heard of a frame that was written on a lane without receipts. */
  function written(e) {
    unacked.delete(e.key);
    heldBytes -= e.bytes;
    e.resolve();
    freed();
    noteHeld();
  }
  /** The relay answered a frame (or refused it): it is no longer ours to keep. */
  function settle(key, fail) {
    const e = unacked.get(key);
    if (!e) return;
    unacked.delete(key);
    heldBytes -= e.bytes;
    if (e.flying) flying--, (flyingBytes -= e.bytes);
    queue = queue.filter((x) => x !== e);
    if (fail) e.reject(fail);
    else {
      const at = now();
      if (e.written) o.onAcked?.(e.bytes, at - Math.max(e.writtenAt, answeredAt));
      answeredAt = at;
      e.resolve();
    }
    freed();
    noteHeld();
    pump();
  }
  /** The lost connection of a socket that threw on write (React Native says INVALID_STATE_ERR, a phone back from the background before the close arrives). */
  function lost() {
    release(false);
    o.onClose();
  }
  /** Writes the queued frames in counter order; the frames written again after a drop go in a window, and fresh ones wait behind them. One its sender has given up on is dropped instead: the person was told that it did not go. */
  function pump() {
    while (live() && queue.length) {
      const e = queue[0];
      if (e.expired?.()) return settle(e.key, new Error(GIVEN_UP));
      if (e.resend && flying > 0 && (flying >= WINDOW_FRAMES || flyingBytes + e.bytes > WINDOW_BYTES)) return;
      try {
        socket.send(e.text);
      } catch {
        lost();
        return;
      }
      queue.shift();
      if (o.receipts === false) {
        written(e);
        continue;
      }
      e.written = true;
      e.writtenAt = now();
      if (e.resend) {
        e.flying = true;
        flying++;
        flyingBytes += e.bytes;
      }
    }
  }
  /** At a hello: with acks, every frame the relay has not answered is written again (the ones written before first, windowed); without, a frame already written is lost as it was, and the ones that never left are written. */
  function resume(hello) {
    acks = relayAcks(hello);
    const all = [...unacked.values()].sort((a, b) => a.seq - b.seq);
    for (const e of all) {
      e.resend = e.written;
      const over = e.expired?.();
      if (!over && !(e.written && !acks)) continue;
      unacked.delete(e.key);
      heldBytes -= e.bytes;
      e.reject(new Error(over ? GIVEN_UP : 'relay disconnected'));
    }
    queue = all.filter((e) => unacked.has(e.key));
    freed();
    noteHeld();
    pump();
  }
  function wait(key, send) {
    // a socket still connecting is not open (it throws on send): the request fails at once and the connect goes on, instead of the throw retiring the connection that is being opened
    if (!live()) return Promise.reject(new Error('relay disconnected'));
    let text;
    try {
      text = JSON.stringify(send);
    } catch (error) {
      // a frame that cannot be written is the caller's error, not the connection's
      return Promise.reject(error);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error('relay acknowledgement timed out'));
      }, timeoutMs);
      pending.set(key, { resolve, reject, timer, t: send.t });
      try {
        socket.send(text);
      } catch {
        // the connection is lost, so every request on it fails as a relay that is not connected and the owner is told, to reconnect now
        lost();
      }
    });
  }
  /** @param {any} msg */
  function answer(msg) {
    if (msg?.t === 'ack') return void settle(`frame:${msg.pair}:${msg.dir}:${msg.ctr}`);
    if (o.receipts === false && msg?.t === 'error' && msg.pair && msg.rid === undefined)
      return void o.onRefused?.(msg.pair, refusalCode(msg));
    if (msg?.t === 'incoming') return void (Number.isSafeInteger(msg.bytes) && msg.bytes > 0 && o.onIncoming?.(msg.bytes));
    const frameKey = msg?.t === 'error' && msg.pair && Number.isSafeInteger(msg.ctr) ? `frame:${msg.pair}:p2m:${msg.ctr}` : null;
    if (frameKey && unacked.has(frameKey)) {
      return void settle(frameKey, new Error(`relay: ${refusalCode(msg)}`));
    }
    if (msg?.t === 'error' && msg.pair && msg.ctr === undefined && msg.rid === undefined) {
      // some refusals (a pair the relay does not know) name no counter: the relay answers the frames of a socket in their order, so it means the oldest one it has not answered
      const first = [...unacked.values()].find((e) => e.pair === msg.pair && e.written && !queue.includes(e));
      if (first) return void settle(first.key, new Error(`relay: ${refusalCode(msg)}`));
    }
    const entry = pending.get(msg?.rid);
    if (entry && (msg.t === 'ok' || msg.t === 'error')) {
      pending.delete(msg.rid);
      clearTimeout(entry.timer);
      if (msg.t === 'error') entry.reject(new Error(`relay: ${refusalCode(msg)}`));
      else entry.resolve(msg);
    } else if (msg?.t === 'frame') o.onFrame(msg);
    else if (msg?.t === 'event') o.onEvent(msg);
  }
  return {
    async connect(url, token) {
      release(false);
      closed = false;
      const owner = generation;
      const ws = o.open(url, token);
      socket = ws;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          connecting = null;
          if (generation === owner) release(false);
          reject(new Error('relay connection timed out'));
        }, timeoutMs);
        connecting = () => {
          clearTimeout(timer);
          reject(new Error('relay disconnected'));
        };
        let ready = false;
        ws.onmessage = (event) => {
          if (generation !== owner) return;
          if (typeof event.data !== 'string' || event.data.length > 400000) {
            lost();
            return;
          }
          let msg;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }
          // whoever asked measures by the answer itself; heard first, it would read as a word of the computer and the next question would come too soon
          if (pending.get(msg?.rid)?.t !== 'ping') o.onHeard?.(msg?.t);
          if (msg?.t === 'hello' && !ready) {
            ready = true;
            connecting = null;
            clearTimeout(timer);
            resume(msg);
            resolve(msg);
            return;
          }
          answer(msg);
        };
        ws.onerror = () => {
          if (generation !== owner) return;
          if (!ready) {
            connecting = null;
            clearTimeout(timer);
            release(false);
            reject(new Error('relay connection failed'));
          }
        };
        ws.onclose = (event) => {
          if (generation !== owner) return;
          clearTimeout(timer);
          connecting = null;
          const refusal = refusalOf(event?.code);
          if (!ready) reject(refusal ? new RelayRefused(refusal) : new Error('relay connection closed'));
          release(false);
          o.onClose(refusal, event?.code);
        };
      });
    },
    acker,
    /** The identity close (sign-out, a pair removed): the socket and every frame and request on it end. */
    close: () => release(true),
    /** Closes the socket and keeps the frames and what waits for them: they are written again on the next one. */
    drop: (/** @type {number} */ code, /** @type {string} */ reason) => release(false, code, reason),
    authenticate(token) {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'auth', token, rid });
    },
    join(pair) {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'pair.join', pair, rid });
    },
    remove(pair) {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'pair.remove', pair, rid });
    },
    connected: () => socket !== null,
    /** The frames held (handed over, not answered) and their bytes. */
    unacked: () => ({ frames: unacked.size, bytes: heldBytes }),
    /**
     * Waits until `bytes` more fit in the bound of 64 frames and 8 MB; called BEFORE sealing, so a counter is never spent on a frame that cannot be held.
     * With nothing held it always admits (a message over the bound could never fit). `signal` ends the wait.
     * @param {number} bytes @param {AbortSignal} [signal]
     */
    async room(bytes, signal) {
      while (unacked.size >= MAX_UNACKED_FRAMES || (unacked.size > 0 && heldBytes + bytes > MAX_UNACKED_BYTES)) {
        if (signal?.aborted) throw new Error('aborted');
        await new Promise((resolve, reject) => {
          const wake = () => (signal?.removeEventListener('abort', stop), resolve(undefined));
          const stop = () => {
            roomWaiters = roomWaiters.filter((w) => w !== wake);
            reject(new Error('aborted'));
          };
          roomWaiters.push(wake);
          signal?.addEventListener('abort', stop, { once: true });
        });
      }
      if (signal?.aborted) throw new Error('aborted');
    },
    /** A request the relay answers ok or refuses, on the Host lane (`host.register`, `host.revoke`). @param {{ t: string, [k: string]: unknown }} m */
    request(m) {
      const rid = `r${++sequence}`;
      return wait(rid, { ...m, rid });
    },
    registerPush(platform, token) {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'push.register', platform, token, rid });
    },
    unregisterPush() {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'push.unregister', rid });
    },
    registerActivity(token) {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'activity.register', token, rid });
    },
    unregisterActivity() {
      const rid = `r${++sequence}`;
      return wait(rid, { t: 'activity.unregister', rid });
    },
    /**
     * Hands a sealed frame over: it resolves on the relay's ack or duplicate, on whichever socket answers, and fails only on a refusal or close().
     * Frames are written in the order they are handed over (the caller seals them in counter order). The same pair, direction and counter handed over again
     * replaces the earlier one, which fails: the Host lane starts a new session's counters again from 1. `expired` says that nobody waits for this frame
     * any more: asked right before each write, so what was given up while the relay was away does not run when it is back.
     * @param {any} frame @param {{ expired?: () => boolean }} [opts]
     */
    send(frame, opts) {
      if (closed) return Promise.reject(new Error('relay disconnected'));
      const key = `frame:${frame.pair}:${frame.dir}:${frame.ctr}`;
      let text;
      try {
        text = JSON.stringify({ t: 'frame', ...frame });
      } catch (error) {
        // a frame that cannot be written is the caller's error, not the connection's
        return Promise.reject(error);
      }
      if (unacked.has(key)) settle(key, new Error('relay: replaced by a newer frame'));
      const entry = {
        key,
        pair: frame.pair,
        seq: ++handed,
        text,
        bytes: text.length,
        expired: opts?.expired,
        written: false,
        writtenAt: 0,
        resend: false,
        flying: false,
      };
      entry.promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
      unacked.set(key, entry);
      heldBytes += entry.bytes;
      queue.push(entry);
      noteHeld();
      pump();
      return entry.promise;
    },
  };
}
