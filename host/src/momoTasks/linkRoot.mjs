// The secret a MoMo home and one of the user's other machines share for their relay session (#5474): the link the owner's app gives the home (`mhl1:<link>.<home>.<secret>`, the only scheme followed), the link the app gives the target with the home's key, and the pair root both derive from it bound to the target's pinned Host id, so a Host that is not that machine can neither read the session nor answer it.
import crypto from 'node:crypto';
import { HostRefusal } from '../hostFs.mjs';

const LINK_ID = /^p_[A-Za-z0-9_-]{8,64}$/;
const RELAY_HOST = /^h_[A-Za-z0-9_-]{16,64}$/;
const PINNED = /^[0-9a-f]{32}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const HOME_LINK = /^mhl1:(p_[A-Za-z0-9_-]{8,64})\.(h_[A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})$/;
const SALT = 'mopilot-homelink-v1';

/** @typedef {{ linkId: string, home: string, secret: string }} HomeLink the relay link id, the home's relay Host id, and the 32-byte secret (base64url) */

/** A machine's link as the home keeps it; anything that is not an `mhl1:` link is refused before any connection. @param {unknown} link @returns {HomeLink} */
export function parseHomeLink(link) {
  const m = typeof link === 'string' ? HOME_LINK.exec(link) : null;
  if (!m) throw new HostRefusal('machine_link_unknown', "MoMo can't reach that machine with the link it has. Allow it again.");
  return { linkId: m[1], home: m[2], secret: m[3] };
}

/** The link the owner's app gives a target with the home's key (`host.clientAdd`), or null when it is not one. @param {unknown} v @returns {HomeLink | null} */
export function targetLinkOf(v) {
  const o = /** @type {any} */ (v);
  if (!o || typeof o !== 'object') return null;
  if (!LINK_ID.test(o.id) || !RELAY_HOST.test(o.home) || !SECRET.test(o.secret)) return null;
  return { linkId: o.id, home: o.home, secret: o.secret };
}

/**
 * The pair root of one home-to-machine session: HKDF over the shared secret, bound to the link, the home's relay id and the target's pinned Host id.
 * @param {HomeLink} link @param {string} pinnedHostId the target's `host.challenge` id
 * @returns {Uint8Array}
 */
export function homeLinkRoot(link, pinnedHostId) {
  if (!PINNED.test(pinnedHostId)) throw new Error('That is not a Host id.');
  const out = crypto.hkdfSync('sha256', Buffer.from(link.secret, 'base64url'), SALT, `${link.linkId}|${link.home}|${pinnedHostId}`, 32);
  return new Uint8Array(out);
}
