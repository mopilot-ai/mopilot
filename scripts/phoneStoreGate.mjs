// The release-train hold (docs/compatibility.md#holding-a-release-for-the-app-store): a desktop release whose phone floor is above what the App Store carries waits. Reads Apple's public lookup of the listing, so it needs no key.
//   node scripts/phoneStoreGate.mjs            says what the App Store carries against this tree's phone floor
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANY, FLOORS, belowFloor } from '../shared/compat.mjs';

/** The phone app's App Store Connect id (mobile/eas.json), public in its listing's address. */
export const APP_STORE_ID = '6836211752';
/** The channels users outside the team get a release from; the others are warned, not held. */
const HELD = ['beta', 'stable'];

/** The newest phone floor this tree asks for, over every pair; {@link ANY} when it asks for none. @param {typeof FLOORS} [floors] */
export function requiredPhone(floors = FLOORS) {
  return [floors.phoneMac.phone, floors.phoneHost.phone].reduce(
    (top, f) => (f && belowFloor(top, f) ? f : /** @type {string} */ (top)),
    ANY,
  );
}

/** Apple's public record of the listing. A query string of its own each time: Apple's CDN keeps the bare address long after a release. @param {number} [now] */
export const lookupUrl = (now = Date.now()) => `https://itunes.apple.com/lookup?id=${APP_STORE_ID}&t=${now}`;

/** The lookup's body, by curl so that the release plan stays synchronous and needs no installed package. @param {typeof execFileSync} [exec] */
export const fetchLookup = (exec = execFileSync) =>
  String(exec('curl', ['--silent', '--show-error', '--fail', '--max-time', '20', lookupUrl()], { encoding: 'utf8' }));

/** The version the App Store sells, or an error naming why it cannot be known. @param {string} body */
export function storeVersion(body) {
  /** @type {any} */
  let answer;
  try {
    answer = JSON.parse(body);
  } catch {
    throw new Error('the App Store lookup did not answer with JSON');
  }
  const version = answer?.results?.[0]?.version;
  if (typeof version !== 'string' || !version) throw new Error('the App Store has no listing it will show for the phone app');
  // two parts is how a store may write a version; anything else cannot be compared and must not pass a floor
  const full = /^\d+\.\d+$/.test(version) ? `${version}.0` : version;
  if (!/^\d+\.\d+\.\d+$/.test(full)) throw new Error(`the App Store's version ${version} cannot be compared`);
  return full;
}

/**
 * Whether a release of this tree may go to `channel`: `ok` false holds it. Nothing is asked, or said, while the tree names no phone floor.
 * A store that cannot be read holds a release that needs one: a floor nobody can meet yet locks paired phones out. For a
 * security fix held by such an outage, `override` with a reason lets it through and says so; a store that answers with an
 * older version is never overridden.
 * @param {string} channel
 * @param {{ lookup?: () => string, floors?: typeof FLOORS, override?: { on: boolean, reason: string } }} [o]
 * @returns {{ ok: boolean, message: string, overridden?: boolean }}
 */
export function phoneStoreGate(channel, { lookup = fetchLookup, floors = FLOORS, override = { on: false, reason: '' } } = {}) {
  const need = requiredPhone(floors);
  if (need === ANY) return { ok: true, message: '' };
  let message;
  let unread = false;
  try {
    const live = storeVersion(lookup());
    if (!belowFloor(live, need))
      return { ok: true, message: `The App Store carries MoPilot for iPhone ${live}; this release needs ${need}.` };
    message = `This release needs MoPilot for iPhone ${need}, and the App Store carries ${live}`;
  } catch (e) {
    unread = true;
    message = `This release needs MoPilot for iPhone ${need}, and ${/** @type {Error} */ (e).message.split('\n')[0]}`;
  }
  if (!HELD.includes(channel)) return { ok: true, message: `Warning: ${message}. Not held on ${channel}.` };
  if (unread && override.on) {
    const reason = override.reason.trim();
    return reason
      ? { ok: true, overridden: true, message: `STORE HOLD OVERRIDDEN: ${message}. Released anyway because: ${reason}` }
      : { ok: false, message: `${message}. Held: the override needs a reason (docs/compatibility.md).` };
  }
  return { ok: false, message: `${message}. Held until the App Store has it (docs/compatibility.md).` };
}

/** The override as the release run's inputs give it. @param {Record<string, string | undefined>} env */
export const overrideFrom = (env) => ({ on: env.RELEASE_STORE_OVERRIDE === 'true', reason: env.RELEASE_STORE_OVERRIDE_REASON ?? '' });

/** The command: `[channel]`, stable unless named. Returns the exit code. @param {string[]} args @param {{ gate?: typeof phoneStoreGate, log?: (line: string) => void }} [o] */
export function main(args, { gate = phoneStoreGate, log = console.log } = {}) {
  const result = gate(args[0] ?? 'stable');
  log(result.message || 'No phone floor: nothing to wait for in the App Store.');
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
