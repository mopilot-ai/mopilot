// Postgres access for Hosts on the relay (#2709): the credential an app issued for one Host (only its SHA-256 is kept), the
// account and app device it belongs to, and the pair (app host lane ↔ Host) it may carry frames on. Removing the pair removes
// the credential (ON DELETE CASCADE), so every path that forgets pairs (revoke, purge) forgets Hosts too, and with them the MoMo
// home links (#5474) either end of which they were.
import { transactionRunner } from './pgTransaction.mjs';

/** @typedef {import('./store.mjs').Db} Db */
/** @typedef {{ hostId: string, userId: string, ownerDeviceId: string, pairId: string, secretHash: Buffer, lastSeenAt: number | null }} HostRow */
/** @typedef {{ linkId: string, userId: string, homeHostId: string, targetHostId: string }} LinkRow */

/** Thrown inside addLink's transaction to undo it: the link id is another link's. */
class LinkTaken extends Error {}

const ms = (/** @type {number} */ n) => new Date(n);

const hostRow = (/** @type {any} */ r) => ({
  hostId: r.host_id,
  userId: r.user_id,
  ownerDeviceId: r.owner_device_id,
  pairId: r.pair_id,
  secretHash: Buffer.from(r.secret_hash),
  lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).getTime() : null,
});

export class HostStore {
  /** @param {Db} db */
  constructor(db) {
    this.db = db;
  }

  /**
   * Adds a Host's credential and its joined pair, in one statement, unless the account already has `cap` Hosts or the id or pair is taken.
   * @param {{ hostId: string, pairId: string, userId: string, laneId: string, ownerDeviceId: string, secretHash: Buffer, now: number, cap: number }} h
   * @returns {Promise<'ok' | 'host_exists' | 'host_limit'>}
   */
  async register({ hostId, pairId, userId, laneId, ownerDeviceId, secretHash, now, cap }) {
    const { rows } = await this.db.query(
      `WITH n AS (SELECT count(*) AS c FROM relay_hosts WHERE user_id = $3::text),
       p AS (
         INSERT INTO relay_pairs (pair_id, user_id, mac_device_id, phone_device_id, join_deadline, created_at, joined_at)
         SELECT $2::text, $3::text, $4::text, $1::text, $6::timestamptz, $6::timestamptz, $6::timestamptz
         WHERE (SELECT c FROM n) < $7::int AND NOT EXISTS (SELECT 1 FROM relay_hosts WHERE host_id = $1::text)
           AND NOT EXISTS (SELECT 1 FROM relay_home_links WHERE link_id = $2::text)
         ON CONFLICT (pair_id) DO NOTHING
         RETURNING pair_id
       )
       INSERT INTO relay_hosts (host_id, user_id, owner_device_id, pair_id, secret_hash, created_at)
       SELECT $1::text, $3::text, $5::text, pair_id, $8::bytea, $6::timestamptz FROM p
       RETURNING host_id`,
      [hostId, pairId, userId, laneId, ownerDeviceId, ms(now), cap, secretHash],
    );
    if (rows.length) return 'ok';
    const { rows: count } = await this.db.query('SELECT count(*) AS c FROM relay_hosts WHERE user_id = $1', [userId]);
    return Number(count[0].c) >= cap ? 'host_limit' : 'host_exists';
  }

  /** @returns {Promise<HostRow | null>} */
  async get(/** @type {string} */ hostId) {
    const { rows } = await this.db.query('SELECT * FROM relay_hosts WHERE host_id = $1', [hostId]);
    return rows[0] ? hostRow(rows[0]) : null;
  }

  /** The Hosts an app device issued, oldest first. @returns {Promise<HostRow[]>} */
  async ofOwner(/** @type {string} */ userId, /** @type {string} */ ownerDeviceId) {
    const { rows } = await this.db.query('SELECT * FROM relay_hosts WHERE user_id = $1 AND owner_device_id = $2 ORDER BY created_at', [
      userId,
      ownerDeviceId,
    ]);
    return rows.map(hostRow);
  }

  /** Removes one Host of the account (its pair, and with it the credential). @returns {Promise<{ hostId: string, pairId: string, laneId: string } | null>} null when there was none; `laneId` is the issuing app's lane */
  async revoke(/** @type {{ hostId: string, userId: string }} */ { hostId, userId }) {
    const { rows } = await this.db.query(
      `DELETE FROM relay_pairs WHERE pair_id = (SELECT pair_id FROM relay_hosts WHERE host_id = $1 AND user_id = $2) RETURNING pair_id, mac_device_id`,
      [hostId, userId],
    );
    return rows.length ? { hostId, pairId: rows[0].pair_id, laneId: rows[0].mac_device_id } : null;
  }

  /** Removes every Host an app device issued (the device was revoked). @returns {Promise<{ hostId: string, pairId: string }[]>} */
  async revokeOwner(/** @type {{ userId: string, ownerDeviceId: string }} */ { userId, ownerDeviceId }) {
    const { rows } = await this.db.query(
      `DELETE FROM relay_pairs WHERE pair_id IN (SELECT pair_id FROM relay_hosts WHERE user_id = $1 AND owner_device_id = $2)
       RETURNING pair_id, phone_device_id`,
      [userId, ownerDeviceId],
    );
    return rows.map((r) => ({ hostId: r.phone_device_id, pairId: r.pair_id }));
  }

  /**
   * Adds a home link between two Hosts of the account; a link the same two Hosts already had is replaced, in the same transaction.
   * Only the app device that issued the target Host may link it (`forbidden` for the account's others), and a link id is never a
   * pair's: a home's frames on it would otherwise reach the target as its app's.
   * @param {{ linkId: string, userId: string, home: string, target: string, createdBy: string, now: number }} l
   * @returns {Promise<{ replaced: string[] } | 'unknown_host' | 'forbidden' | 'link_exists'>} the links it replaced (not this one: an add sent again replaces nothing)
   */
  async addLink({ linkId, userId, home, target, createdBy, now }) {
    try {
      return await transactionRunner(/** @type {any} */ (this.db))(async (tx) => {
        const { rows: owned } = await tx.query(
          'SELECT host_id, owner_device_id FROM relay_hosts WHERE host_id IN ($1, $2) AND user_id = $3',
          [home, target, userId],
        );
        if (owned.length !== 2) return 'unknown_host';
        if (owned.find((h) => h.host_id === target).owner_device_id !== createdBy) return 'forbidden';
        if ((await tx.query('SELECT 1 FROM relay_pairs WHERE pair_id = $1', [linkId])).rows.length) return 'link_exists';
        const { rows: old } = await tx.query(
          'DELETE FROM relay_home_links WHERE home_host_id = $1 AND target_host_id = $2 RETURNING link_id',
          [home, target],
        );
        const { rows } = await tx.query(
          `INSERT INTO relay_home_links (link_id, user_id, home_host_id, target_host_id, created_by_device, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (link_id) DO NOTHING RETURNING link_id`,
          [linkId, userId, home, target, createdBy, ms(now)],
        );
        if (!rows.length) throw new LinkTaken();
        return { replaced: old.map((r) => r.link_id).filter((id) => id !== linkId) };
      });
    } catch (e) {
      if (e instanceof LinkTaken) return 'link_exists';
      throw e;
    }
  }

  /**
   * Removes one home link of the account, for the app device that issued its target Host.
   * @returns {Promise<{ targetHostId: string } | 'forbidden' | null>} null when the account has no such link
   */
  async removeLink(/** @type {{ linkId: string, userId: string, ownerDeviceId: string }} */ { linkId, userId, ownerDeviceId }) {
    const { rows } = await this.db.query(
      `WITH l AS (
         SELECT l.link_id, l.target_host_id, t.owner_device_id FROM relay_home_links l
         JOIN relay_hosts t ON t.host_id = l.target_host_id WHERE l.link_id = $1 AND l.user_id = $2
       ),
       d AS (DELETE FROM relay_home_links WHERE link_id IN (SELECT link_id FROM l WHERE owner_device_id = $3) RETURNING target_host_id)
       SELECT (SELECT target_host_id FROM d) AS removed, (SELECT count(*) FROM l) AS found`,
      [linkId, userId, ownerDeviceId],
    );
    if (rows[0].removed) return { targetHostId: rows[0].removed };
    return Number(rows[0].found) ? 'forbidden' : null;
  }

  /** Whether an id is a home link's (a pair may not take it). @param {string} id */
  async linkTaken(id) {
    return (await this.db.query('SELECT 1 FROM relay_home_links WHERE link_id = $1', [id])).rows.length > 0;
  }

  /**
   * A home link that may carry frames now: it exists and both its Hosts are still the account's.
   * @param {string} linkId @returns {Promise<LinkRow | null>}
   */
  async link(linkId) {
    const { rows } = await this.db.query(
      `SELECT l.link_id, l.user_id, l.home_host_id, l.target_host_id FROM relay_home_links l
       JOIN relay_hosts h ON h.host_id = l.home_host_id AND h.user_id = l.user_id
       JOIN relay_hosts t ON t.host_id = l.target_host_id AND t.user_id = l.user_id
       WHERE l.link_id = $1`,
      [linkId],
    );
    const r = rows[0];
    return r ? { linkId: r.link_id, userId: r.user_id, homeHostId: r.home_host_id, targetHostId: r.target_host_id } : null;
  }

  /** Notes that the Host connected. */
  async touch(/** @type {string} */ hostId, /** @type {number} */ now) {
    await this.db.query('UPDATE relay_hosts SET last_seen_at = $2 WHERE host_id = $1', [hostId, ms(now)]);
  }
}
