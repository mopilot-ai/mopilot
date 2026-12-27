// When the phone's relay link dials next: the wait after each kind of failure, the relay's own wait that nothing ends early, and the least time between two dials.
import {
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  FLAP_GUARD_MS,
  LONG_OUTAGE_CAP_MS,
  LONG_OUTAGE_DIALS,
  NO_NET_TRY_MS,
  REFUSAL_BASE_MS,
  REFUSAL_CAP_MS,
} from './linkTypes';
import type { Model } from './linkModel';

/** The next number of the model's own sequence, so a run can be played again from its seed. */
export const rand = (m: Model) => {
  m.seed = (m.seed + 0x6d2b79f5) >>> 0;
  let t = m.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The relay said no: how long to wait, half to all of the doubled wait so a full relay's turned-away phones do not come back together. */
export const refusalWait = (m: Model) =>
  Math.round(Math.min(REFUSAL_CAP_MS, REFUSAL_BASE_MS * 2 ** Math.min(m.refusals++, 10)) * (0.5 + rand(m) / 2));

/** The relay said no and its wait has not run out: nothing the phone does ends it early. */
export const holding = (m: Model, at: number) => (m.cause === 'refused' || m.cause === 'busy') && m.dialAt !== null && m.dialAt > at;

/** A dial may start at `at`; nothing moves while the relay's own wait runs. */
export function dialAfter(m: Model, at: number) {
  if (holding(m, at)) return;
  // one rule for every dial, whatever asked for it: the relay's connect bucket gives one a second
  m.dialAt = Math.max(at, m.lastDialAt + FLAP_GUARD_MS);
}

/** Full jitter: anywhere from now to the doubled wait. A deliberate close with a clean record dials at once; with no network reported the tries are spaced out. */
export function redial(m: Model, now: number, atOnce: boolean) {
  const cap = Math.min(m.failures < LONG_OUTAGE_DIALS ? BACKOFF_CAP_MS : LONG_OUTAGE_CAP_MS, BACKOFF_BASE_MS * 2 ** m.failures);
  const wait = atOnce && m.failures === 0 ? 0 : Math.floor(rand(m) * cap);
  dialAfter(m, now + wait + (m.net === 'none' ? NO_NET_TRY_MS : 0));
}

/** A person or another network asks: what failed before says nothing of the next dial. */
export const forget = (m: Model) => void Object.assign(m, { failures: 0, slowDials: 0 });
