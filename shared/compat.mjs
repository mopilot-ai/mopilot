// The compatibility contract between the phone, the Mac and the Host (docs/compatibility.md): the oldest version of each side the other still works with, which side must update, and the one sentence that says so.
import { compareVersionParts, parseExactVersion } from './exactSemver.mjs';

/** @typedef {'phone' | 'mac' | 'host'} Side */
/** @typedef {'phoneMac' | 'phoneHost' | 'macHost'} Pair */
/** @typedef {Partial<Record<Side, string>>} Floors */

/** No floor: every version of that side is served. */
export const ANY = '0.0.0';

/**
 * For each pair, the oldest version of each side that the other side of the pair works with. The phone's are its own marketing
 * versions (mobile/config/version.json); the Mac's and the Host's are app release versions. A change on the wire that an older
 * peer cannot read raises the floor of that peer in the release that ships it, with a row in docs/compatibility.md.
 */
export const FLOORS = Object.freeze({
  phoneMac: Object.freeze({ phone: ANY, mac: ANY }),
  phoneHost: Object.freeze({ phone: ANY, host: ANY }),
  macHost: Object.freeze({ mac: ANY, host: ANY }),
});

/** The sides, for reading floors a peer sends. */
const SIDES = /** @type {const} */ (['phone', 'mac', 'host']);

/** A version without its pre-release or build suffix, or null when it cannot be read. @param {unknown} v */
const release = (v) => (typeof v === 'string' ? parseExactVersion(v.split('+')[0].split('-')[0]) : null);

/** Whether `version` is older than `floor`. An unreadable version, or no floor, never is: an unknown is no reason to lock anyone out. @param {unknown} version @param {unknown} floor */
export function belowFloor(version, floor) {
  const v = release(version);
  const f = release(floor);
  return !!v && !!f && compareVersionParts(v, f) < 0;
}

/** The floors a peer sent, keeping only readable versions above {@link ANY}; undefined when none is left, so nothing is stored or shown for it. @param {unknown} raw @returns {Floors | undefined} */
export function readFloors(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  /** @type {Floors} */
  const out = {};
  for (const side of SIDES) {
    const floor = /** @type {Record<string, unknown>} */ (raw)[side];
    if (typeof floor === 'string' && belowFloor(ANY, floor)) out[side] = floor;
  }
  return Object.keys(out).length ? out : undefined;
}

/** What this build asks of the phone that pairs with this Mac, as `machine.hello` sends it. @param {typeof FLOORS} [floors] */
export const macAsks = (floors = FLOORS) => readFloors({ phone: floors.phoneMac.phone });

/** What a Host of this build asks of the apps that reach it, as `host.status` sends it. @param {typeof FLOORS} [floors] */
export const hostAsks = (floors = FLOORS) => readFloors({ mac: floors.macHost.mac, phone: floors.phoneHost.phone });

/**
 * Which side of a pair has to update, if any: this side, when it is older than a floor the peer sent; else the peer, when it is
 * older than this build's floor for it. `at` is the version it needs.
 * @param {object} o
 * @param {Pair} o.pair
 * @param {{ side: Side, version: unknown }} o.mine
 * @param {{ side: Side, version: unknown, floors?: unknown }} o.theirs
 * @param {typeof FLOORS} [o.floors] this build's floors
 * @returns {{ side: Side, at: string } | null}
 */
export function updateNeed({ pair, mine, theirs, floors = FLOORS }) {
  const asked = readFloors(theirs.floors)?.[mine.side];
  if (asked && belowFloor(mine.version, asked)) return { side: mine.side, at: asked };
  const own = /** @type {Floors} */ (floors[pair])[theirs.side];
  if (own && belowFloor(theirs.version, own)) return { side: theirs.side, at: own };
  return null;
}

/**
 * The one sentence that asks for an update, whatever noticed the gap: a version floor or a missing capability.
 * `where` names the computer or phone ("your computer", "your Mac", a machine's name, "this phone"); `to` is what the update makes
 * possible ("rename chats from your phone"), left out when everything is blocked.
 * @param {string} where @param {string} [to]
 */
export const updateLine = (where, to) => `Update MoPilot on ${where}${to ? ` to ${to}` : ''}.`;
