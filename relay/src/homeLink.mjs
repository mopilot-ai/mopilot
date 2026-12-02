// MoMo's home link on the relay (#5474): the Host that holds MoMo's home reaches a Host on another of the account's machines. The
// app adds the link on its host lane (`homelink.add`); the home dials with its own Host credential on `?as=homelink&link=<id>`, under
// the relay id `<home>~t<target>`, and its frames (pair = the link id) go live to the target Host and back. Nothing is stored; a link
// that is removed, or whose Host goes, closes the home's lane with 4403 and tells the target `pair.removed`.
import { isPairId } from './frames.mjs';

/** @typedef {import('./hub.mjs').Hub} Hub */
/** @typedef {import('./connection.mjs').Conn} Conn */
/** @typedef {import('./connection.mjs').Identity} Identity */
/** @typedef {import('./hostStore.mjs').LinkRow} LinkRow */

/** @type {WeakMap<object, Map<string, string>>} per hub: home link id → the relay id of its lane while connected */
const LANES = new WeakMap();

/** A hub's connected home link lanes, by link id. @param {Hub} hub @returns {Map<string, string>} */
export function lanesOf(hub) {
  let lanes = LANES.get(hub);
  if (!lanes) LANES.set(hub, (lanes = new Map()));
  return lanes;
}

/** The relay id of a home link's lane. @param {string} home @param {string} target */
export const linkLaneId = (home, target) => `${home}~t${target}`;

/**
 * The identity a Host's credential has on its home link's lane; `revoked` for a well-formed link that is not one this Host may
 * use now (gone, another Host's, or one of its Hosts no longer the account's); null for a link id that is not one.
 * @param {Hub} hub @param {Identity} host the Host's own identity (verifyHost) @param {string | null} linkId
 * @returns {Promise<Identity | null | 'revoked'>}
 */
export async function homeLinkIdentity(hub, host, linkId) {
  if (!isPairId(linkId)) return null;
  const row = await hub.hosts.link(/** @type {string} */ (linkId));
  if (!row || row.homeHostId !== host.deviceId) return 'revoked';
  return {
    userId: row.userId,
    deviceId: linkLaneId(row.homeHostId, row.targetHostId),
    baseDeviceId: row.homeHostId,
    kind: 'homelink',
    link: row.linkId,
    target: row.targetHostId,
    expMs: Number.MAX_SAFE_INTEGER,
    ...(host.ip && { ip: host.ip }),
  };
}

/** Whether a home link's lane may no longer be (checked again once its socket has started). @param {Hub} hub @param {Identity} identity */
export async function linkGone(hub, identity) {
  if (identity.kind !== 'homelink') return false;
  const row = await hub.hosts.link(String(identity.link));
  return !row || row.homeHostId !== identity.baseDeviceId;
}

/** What a home's hello lists (none for any other socket): its one link, joined from the start. @param {Hub} hub @param {Identity} identity */
export const linkPair = (hub, identity) =>
  identity.kind === 'homelink'
    ? [{ pair: identity.link, role: 'mac', joined: true, peerOnline: hub.conns.has(String(identity.target)) }]
    : [];

/**
 * The key a device's frame and connect buckets go by: a home link's lane pays from its home Host's, so a home with many links (or
 * one that dials them over and over) is held to one Host's rate.
 * @param {Identity} identity
 */
export const bucketId = (identity) => (identity.kind === 'homelink' ? String(identity.baseDeviceId) : identity.deviceId);

/**
 * Tells the other end of each home link that this end came or went: a home's lane tells its target, a target Host tells the lanes
 * of the links that reach it. Lanes are found through `lanesOf(hub)`, kept here.
 * @param {Hub} hub @param {Conn} conn @param {boolean} online
 */
export async function linkPeers(hub, conn, online) {
  const { deviceId, kind, link, target } = conn.identity;
  if (kind === 'homelink') {
    if (online) lanesOf(hub).set(String(link), deviceId);
    else if (lanesOf(hub).get(String(link)) === deviceId) lanesOf(hub).delete(String(link));
    const peer = hub.conns.get(String(target));
    if (peer) await hub.send(peer, { t: 'event', ev: 'peer', pair: link, online });
    return;
  }
  if (kind !== 'host') return;
  for (const [id, laneId] of lanesOf(hub)) {
    const lane = hub.conns.get(laneId);
    if (lane?.identity.link === id && lane.identity.target === deviceId) await hub.send(lane, { t: 'event', ev: 'peer', pair: id, online });
  }
}

/**
 * Where a frame on a home link goes. Undefined: not a home link frame as far as the lanes connected now show (the caller reads the
 * pair table, and asks again with `lookup` when the pair is not there). Otherwise the peer it goes to, or the error it is answered with.
 * @param {Hub} hub @param {Identity} identity @param {{ pairId: string, dir: string }} f @param {boolean} lookup
 * @returns {Promise<{ peerId: string } | { code: string } | undefined>}
 */
export async function linkRoute(hub, identity, f, lookup) {
  const { kind, deviceId } = identity;
  if (kind === 'homelink') {
    if (f.pairId !== identity.link) return { code: 'unknown_pair' };
    return f.dir === 'm2p' ? { peerId: String(identity.target) } : { code: 'bad_dir' };
  }
  if (kind !== 'host') return undefined;
  /** @type {string | undefined} */
  let peerId;
  if (!lookup) {
    peerId = lanesOf(hub).get(f.pairId);
    const lane = peerId ? hub.conns.get(peerId) : undefined;
    if (lane?.identity.link !== f.pairId || lane.identity.target !== deviceId) return undefined;
  } else {
    const row = await hub.hosts.link(f.pairId);
    if (row?.targetHostId !== deviceId) return { code: 'unknown_pair' };
    // the home is not connected: the frame is answered peer_offline, as on any Host pair
    peerId = linkLaneId(row.homeHostId, row.targetHostId);
  }
  return f.dir === 'p2m' ? { peerId: /** @type {string} */ (peerId) } : { code: 'bad_dir' };
}

/**
 * Reads a frame's pair: a home link's frame is answered here (`done`), live only like a Host pair's (`live` is hosts.mjs liveFrame,
 * passed in as hosts.mjs imports this module); any other comes back with its pair row for the hub's own path. A frame answered
 * here comes back with no pair row, so the hub's unknown-pair check ends it without a second answer.
 * @param {Hub} hub @param {Conn} conn @param {{ pairId: string, dir: string, ctr: number, nonce: Buffer, box: Buffer }} f
 * @param {(code: string, extra?: object) => Promise<boolean>} fail @param {boolean} again a new attempt that already paid its rate limits
 * @param {(hub: Hub, conn: Conn, f: any, peerId: string, fail: (code: string, extra?: object) => Promise<boolean>) => Promise<void>} live
 * @returns {Promise<{ pair: any, done: boolean }>}
 */
export async function linkFrame(hub, conn, f, fail, again, live) {
  let route = await linkRoute(hub, conn.identity, f, false);
  const pair = route ? null : await hub.pairRow(f.pairId);
  if (!route && !pair && conn.identity.kind === 'host') route = await linkRoute(hub, conn.identity, f, true);
  if (!route) return { pair, done: false };
  if ('code' in route) await fail(route.code, { pair: f.pairId });
  else if (again || (await hub.pace(conn, hub.pairBuckets.get(f.pairId).take()))) await live(hub, conn, f, route.peerId, fail);
  return { pair: null, done: true };
}

/**
 * A home link is gone: its lane is closed with 4403 (the home's link reads that as for good) and the target Host is told.
 * @param {Hub} hub @param {string} linkId @param {string} targetHostId
 */
export async function endLink(hub, linkId, targetHostId) {
  const laneId = lanesOf(hub).get(linkId);
  lanesOf(hub).delete(linkId);
  const lane = laneId ? hub.conns.get(laneId) : undefined;
  if (lane && lane.identity.link === linkId) {
    hub.conns.delete(String(laneId));
    hub.drop(lane, 4403, 'revoked');
  }
  const target = hub.conns.get(targetHostId);
  if (target) await hub.send(target, { t: 'event', ev: 'pair.removed', pair: linkId, reason: 'revoked' });
}

/**
 * A Host lost its credential (revoked, or its app device was): the links it was either end of went with it in the database, so the
 * lanes of those that are connected are ended here.
 * @param {Hub} hub @param {string} hostId
 */
export async function endLinksOf(hub, hostId) {
  for (const [id, laneId] of [...lanesOf(hub)]) {
    const who = hub.conns.get(laneId)?.identity;
    if (who?.link === id && (who.baseDeviceId === hostId || who.target === hostId)) await endLink(hub, id, String(who.target));
  }
}

/**
 * `homelink.add` { home, target, link } and `homelink.remove` { link } from an app's host lane (the caller checked the lane and the ids):
 * only the app device that issued the target Host may make or end its links.
 * @param {Hub} hub @param {Conn} conn @param {any} m @param {string | undefined} rid @param {(code: string, extra?: object) => Promise<boolean>} fail
 */
export async function linkControl(hub, conn, m, rid, fail) {
  const { userId } = conn.identity;
  if (m.t === 'homelink.add') {
    const r = await hub.hosts.addLink({
      linkId: m.link,
      userId,
      home: m.home,
      target: m.target,
      createdBy: String(conn.identity.baseDeviceId),
      now: hub.now(),
    });
    if (typeof r === 'string') return void (await fail(r, { link: m.link }));
    for (const old of r.replaced) await endLink(hub, old, m.target);
    hub.log('homelink_add', { pairs: r.replaced.length });
    return void (await hub.send(conn, { t: 'ok', op: 'homelink.add', link: m.link, rid }));
  }
  const gone = await hub.hosts.removeLink({ linkId: m.link, userId, ownerDeviceId: String(conn.identity.baseDeviceId) });
  if (gone === 'forbidden') return void (await fail(gone, { link: m.link }));
  if (gone) await endLink(hub, m.link, gone.targetHostId);
  // the app sends a remove again until it is answered, so one already gone is answered too
  return void (await hub.send(conn, { t: 'ok', op: 'homelink.remove', link: m.link, removed: !!gone, rid }));
}
