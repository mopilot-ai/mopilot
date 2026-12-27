// The hub's two periodic jobs: the ping round (end sockets that stopped answering or whose token ran out) and the mailbox
// sweep (drop frames past their TTL and tell their senders).

import { messageOf } from './processGuards.mjs';
import { isHostKind, peerChanged } from './hosts.mjs';

/** @typedef {import('./hub.mjs').Hub} Hub */

/**
 * A Mac's presence as the relay holds it; a line is logged when it changes.
 * @param {Hub} hub @param {string} deviceId @param {'online' | 'sleeping'} state
 * @returns {boolean} false when it only says again that it sleeps, as it does in every dark wake: its phones know, and it was not there meanwhile
 */
export function setPresence(hub, deviceId, state) {
  cancelHeld(hub, deviceId);
  const was = hub.presence.get(deviceId)?.state;
  if (was === 'sleeping' && state === was) return false;
  if (was !== state) hub.log('presence', { device: deviceId, state });
  hub.presence.set(deviceId, { state, at: hub.now() });
  return true;
}

/** What a phone's hello says of its Mac: how it is and, when it sleeps, since when. @param {Hub} hub @param {string} deviceId */
export function presenceTold(hub, deviceId) {
  const mac = hub.presence.get(deviceId);
  return { presence: mac?.state ?? 'gone', ...(mac?.state === 'sleeping' ? { presenceAt: mac.at } : {}) };
}

/** Drops a device's presence, logging `gone` when it had one. @param {Hub} hub @param {string} deviceId */
export function forgetPresence(hub, deviceId) {
  cancelHeld(hub, deviceId);
  if (hub.presence.delete(deviceId)) hub.log('presence', { device: deviceId, state: 'gone' });
}

/** A Mac that closes with this code took its line for dead and opens another (electron/remote/relayClient.cjs CLOSE_STALE): it is not leaving. */
const COMING_BACK = 4000;
/** So long a Mac that is coming back has before its phones hear that it went: of the 188 times they heard it for this reason in 11 days of December 2026, it was back within this in 150. */
const BACK_MS = 10_000;

/**
 * What a hub keeps for the news it holds back about a Mac that went, the word to its phones (`gone`) and the machineOffline push: the clock they wait on (a test replaces it), how long the push waits, and each Mac's one pending timer.
 * @param {number} [ms] @returns {{ timers: { set: (fn: () => unknown, ms: number) => any, clear: (timer: any) => void }, ms: number, pushes: Map<string, any>, gone: Map<string, any> }}
 */
export const newOfflineHold = (ms = 120_000) => ({
  timers: { set: setTimeout, clear: clearTimeout },
  ms,
  pushes: new Map(),
  gone: new Map(),
});

/** Drops what is held about a Mac (it is back, says it is sleeping, or was removed). @param {Hub} hub @param {string} deviceId */
export function cancelHeld(hub, deviceId) {
  for (const held of [hub.hold.pushes, hub.hold.gone]) {
    const timer = held.get(deviceId);
    if (timer) hub.hold.timers.clear(timer);
    held.delete(deviceId);
  }
}

/** Tells the phones of a Mac that is coming back that it went, unless it is there in time; until then they are told nothing. @param {Hub} hub @param {string} deviceId */
function holdGone(hub, deviceId) {
  const timer = hub.hold.timers.set(async () => {
    hub.hold.gone.delete(deviceId);
    if (hub.conns.has(deviceId)) return;
    forgetPresence(hub, deviceId);
    try {
      await hub.broadcastPresence(deviceId);
    } catch (e) {
      hub.log('error', { device: deviceId, message: messageOf(e) });
    }
  }, BACK_MS);
  timer.unref?.();
  hub.hold.gone.set(deviceId, timer);
}

/**
 * Holds the machineOffline push of a Mac that vanished for `offlinePushMs`; a Mac has at most one pending. It goes out only if the
 * Mac is still gone then (nothing cancelled it). The timer is unref'ed and cleared by a shutdown.
 * @param {Hub} hub @param {string} deviceId
 */
export function holdOfflinePush(hub, deviceId) {
  if (hub.hold.pushes.has(deviceId)) return;
  const timer = hub.hold.timers.set(() => {
    hub.hold.pushes.delete(deviceId);
    if (hub.conns.has(deviceId) || hub.presence.get(deviceId)?.state === 'sleeping') return;
    return sendOfflinePush(hub, deviceId);
  }, hub.hold.ms);
  timer.unref?.();
  hub.hold.pushes.set(deviceId, timer);
}

/** @param {Hub} hub @param {string} deviceId */
export async function sendOfflinePush(hub, deviceId) {
  try {
    for (const p of await hub.store.phonesOfMac(deviceId)) {
      if (hub.draining || hub.conns.has(deviceId)) return;
      await hub.push.request({ pairId: p.pairId, phoneDeviceId: /** @type {string} */ (p.phoneDeviceId) }, 'machineOffline', p.pairId);
    }
  } catch (e) {
    hub.log('error', { device: deviceId, message: messageOf(e) });
  }
}

/**
 * How many rounds a phone gets for each one of a Mac's. On a weak link one frame can take longer than three rounds, and the pong waits behind
 * it: judged like a Mac, a phone would be cut in the middle of an upload, dial again and be cut again.
 */
const PHONE_ROUNDS = 3;

/** Whether this socket's turn comes only every PHONE_ROUNDS: a phone, or an app's Host lane (it may be a phone's). @param {import('./connection.mjs').Conn} conn */
const restsThisRound = (conn) =>
  (conn.identity.kind === 'phone' || conn.identity.kind === 'hostlink') && conn.rounds++ % PHONE_ROUNDS !== 0;

/** Every ping interval: ping each socket whose turn it is, end the ones that missed `missedPings`, and end the ones whose token ran out without a refresh. */
export function tickHub(/** @type {Hub} */ hub, /** @type {number} */ missedPings, /** @type {number} */ graceMs) {
  const now = hub.now();
  for (const conn of [...hub.conns.values()]) {
    if (now > conn.identity.expMs + graceMs) {
      hub.drop(conn, 4401, 'token_expired');
      afterTick(hub, conn, 4401);
    } else if (conn.paused) {
      // a socket the relay stopped reading cannot be heard answering a ping; it is judged again once it is read
      conn.missed = 0;
    } else if (restsThisRound(conn)) {
      // not its turn: neither pinged nor judged
    } else if (conn.missed >= missedPings) {
      conn.why ??= 'ping_miss';
      conn.socket.terminate();
      afterTick(hub, conn, 1006);
    } else {
      conn.missed++;
      try {
        conn.socket.ping();
      } catch {
        // a socket that cannot even be written to is judged in the next round, a phone's too
        conn.missed = missedPings;
        conn.rounds = 0;
      }
    }
  }
  hub.push.prune(now);
  for (const buckets of [
    hub.pairBuckets,
    hub.frameBuckets,
    hub.receiptBuckets,
    hub.controlBuckets,
    hub.connectBuckets,
    hub.hostAuthBuckets,
    hub.hostAddressBuckets,
  ])
    buckets.prune();
}

/** Runs a connection's close handling behind whatever it is still doing. */
export function afterTick(/** @type {Hub} */ hub, /** @type {import('./connection.mjs').Conn} */ conn, /** @type {number} */ code) {
  conn.queue = conn.queue
    .then(() => hub.closed(conn, code))
    .catch((e) => hub.log('error', { device: conn.identity.deviceId, message: messageOf(e) }));
}

/** Drops expired mailbox frames and tells the senders (now, or when they next connect). */
export async function sweepHub(/** @type {Hub} */ hub) {
  for (const pairId of (await hub.mailbox?.sweep()) ?? []) {
    const pair = await hub.store.getPair(pairId);
    for (const [dir, id] of /** @type {const} */ ([
      ['m2p', pair?.macDeviceId],
      ['p2m', pair?.phoneDeviceId],
    ])) {
      const sender = hub.conns.get(String(id));
      if (sender) await hub.deliverDurableDrops(sender, pairId, dir);
    }
  }
  for (const d of await hub.store.sweepExpired(hub.now())) {
    const pair = await hub.store.getPair(d.pairId);
    if (!pair) continue;
    const sender = hub.conns.get(String(d.dir === 'm2p' ? pair.macDeviceId : pair.phoneDeviceId));
    if (sender) await hub.deliverDrops(sender, d.pairId, d.dir);
  }
  // pairs nobody joined are forgotten: the cached rows of them go too
  try {
    await hub.store.sweepPendingPairs(hub.now());
    await hub.store.sweepRevoked(hub.now());
  } finally {
    hub.cache.clear();
  }
}

/** Stops the hub: see Hub.shutdown. */
export async function shutdownHub(/** @type {Hub} */ hub, /** @type {number} */ graceMs) {
  hub.draining = true;
  for (const id of [...hub.hold.pushes.keys(), ...hub.hold.gone.keys()]) cancelHeld(hub, id);
  const deadline = Date.now() + graceMs;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const expired = new Promise((resolve) => (timer = setTimeout(resolve, graceMs)));
  // a handler that finishes may start a delivery, which may be waited on in turn: look again until nothing is left or time runs out
  const settled = (async () => {
    for (;;) {
      const busy = [...hub.all].flatMap((c) => [c.queue, ...c.kicks]);
      await Promise.allSettled(busy);
      if (Date.now() >= deadline || ![...hub.all].some((c) => c.kicks.size)) return;
    }
  })();
  await Promise.race([settled, expired]);
  clearTimeout(timer);
  for (const c of hub.all) hub.drop(c, 1012, 'restarting');
  hub.conns.clear();
}

/** The close codes the relay and the standard use; any other is a client's own choice and must not make a series each. */
const KNOWN_CLOSE = new Set([1000, 1001, 1005, 1006, 1008, 1009, 1011, 1012, 1013, 4000, 4401, 4403, 4423, 4429, 4500, 4503]);
const closeLabel = (/** @type {number} */ code) => (KNOWN_CLOSE.has(code) ? String(code) : 'other');

/**
 * Handles a socket's close. The connection stays in `hub.all` until this has finished, so a shutdown waits for the database
 * work a closing Mac still has (its presence, the offline push) instead of ending the pool under it.
 * @param {Set<number>} clean close codes a Mac sends on purpose
 */
export async function closeHub(
  /** @type {Hub} */ hub,
  /** @type {import('./connection.mjs').Conn} */ conn,
  /** @type {number} */ code,
  clean,
) {
  try {
    conn.closed = true;
    const { deviceId, kind } = conn.identity;
    hub.metrics.inc(
      'relay_closes_total',
      { code: closeLabel(code) },
      1,
      'Sockets closed, by close code (a code a client chose is counted as client)',
    );
    // logged for a replaced socket too. `reason` is what the relay did (ping_miss, token_expired, replaced, ...), set where it ended the socket, never inferred from the code
    if (!conn.logged) hub.log('close', { device: deviceId, kind, code, ageMs: hub.now() - conn.openedAt, reason: conn.why ?? 'client' });
    conn.logged = true;
    if (hub.conns.get(deviceId) !== conn) return;
    hub.conns.delete(deviceId);

    // the other end of a Host pair, and a phone's Mac, is told this end went (a shutdown tells nobody: everyone reconnects)
    if ((isHostKind(kind) || kind === 'phone') && !hub.draining) await peerChanged(hub, conn, await hub.pairsOf(deviceId), false);
    // sockets closed by a shutdown say nothing about their Macs: the relay is going, not they
    if (kind !== 'desktop' || hub.draining) return;
    // a Mac that said it was sleeping stays "sleeping"; otherwise it is gone, and a Mac that vanished raises machineOffline
    if (hub.presence.get(deviceId)?.state === 'sleeping') return;
    if (code === COMING_BACK) return holdGone(hub, deviceId);
    forgetPresence(hub, deviceId);
    await hub.broadcastPresence(deviceId);
    if (clean.has(code) || (code >= 4000 && code < 5000)) return;
    holdOfflinePush(hub, deviceId);
  } finally {
    hub.all.delete(conn);
  }
}

/**
 * Whether a device may connect now: null, or why not. Sockets still starting count, closed ones do not, and a device that
 * already has a socket replaces it, so its own old socket never counts against a cap.
 * @param {Hub} hub @param {import('./connection.mjs').Identity} identity @param {import('./connection.mjs').Conn | null} self the connection asking, when it is already part of the hub
 * @returns {'restarting' | 'busy' | 'account_limit' | null}
 */
export function refusalFor(hub, identity, self) {
  if (hub.draining) return 'restarting';
  const others = [...hub.all].filter((c) => c !== self && !c.closed && !c.gone && c.identity.deviceId !== identity.deviceId);
  if (others.length >= hub.limits.maxConnections) return 'busy';
  // a Host's socket is bounded by the account's Host cap (host.register), not the device cap; a home link's by its Hosts
  if (identity.kind === 'host' || identity.kind === 'homelink') return null;
  const own = others.filter(
    (c) => c.identity.userId === identity.userId && c.identity.kind !== 'host' && c.identity.kind !== 'homelink',
  ).length;
  return own >= hub.limits.maxConnectionsPerAccount ? 'account_limit' : null;
}
