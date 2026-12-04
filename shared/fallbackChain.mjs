// The user's fallback order (Settings → General): up to three agents or logins a chat moves through when one can't answer, how a login is keyed for its rest, and which step comes next. Pure, so the Host's chain can use the same composition.
import { parseKind } from './harnessKind.mjs';
import { failurePhrase } from './failureReason.mjs';
import { identityKey } from './identityKey.mjs';

/** The most steps a chain holds. */
export const MAX_FALLBACK_STEPS = 3;
/** Below this fraction of its usage left, a chat moves on before the next message runs into the limit. */
export const NEARLY_EXHAUSTED = 0.05;

/** @typedef {{ harness: string, account: string | null }} FallbackStep */

/** @param {FallbackStep} step */
export const loginKey = (step) => identityKey(step.harness, step.account);

/** @param {unknown} value @returns {FallbackStep | null} */
export function fallbackStep(value) {
  const v = /** @type {{ harness?: unknown, account?: unknown } | null} */ (value && typeof value === 'object' ? value : null);
  if (!v || typeof v.harness !== 'string' || !parseKind(v.harness)) return null;
  return { harness: v.harness, account: typeof v.account === 'string' && v.account ? v.account : null };
}

/**
 * The steps the user saved, in their order, without repeats or ones this build can't read.
 * @param {{ fallbackChain?: unknown } | null | undefined} prefs
 * @returns {FallbackStep[]}
 */
export function savedFallbackSteps(prefs) {
  const saved = Array.isArray(prefs?.fallbackChain) ? prefs.fallbackChain : [];
  /** @type {Map<string, FallbackStep>} */
  const steps = new Map();
  for (const value of saved) {
    const step = fallbackStep(value);
    if (step) steps.set(loginKey(step), step);
  }
  return [...steps.values()].slice(0, MAX_FALLBACK_STEPS);
}

/** The chain that may move a chat: none until the user switched it on. @param {{ fallbackOn?: unknown, fallbackChain?: unknown } | null | undefined} prefs */
export const fallbackSteps = (prefs) => (prefs?.fallbackOn === true ? savedFallbackSteps(prefs) : []);

/**
 * The steps still worth trying after the login `current` failed, in the user's order: not the one that failed, not one already
 * tried since the chat last got an answer, not one resting.
 * @param {object} o
 * @param {FallbackStep[]} o.steps with each step's account resolved
 * @param {string} o.current the failed login's key
 * @param {readonly string[]} [o.tried]
 * @param {(key: string) => boolean} o.resting
 */
export function nextSteps({ steps, current, tried = [], resting }) {
  return steps.filter((step) => {
    const key = loginKey(step);
    return key !== current && !tried.includes(key) && !resting(key);
  });
}

/**
 * What a chat that its order moved says above the composer, from its saved record; null when there is nothing to say (it is
 * home, the next message takes it there, or the user kept it where it was).
 * @param {import('./fallbackChain.mjs').FallbackRecord | null | undefined} record
 */
export function fallbackNotice(record) {
  if (!record?.home || !record.on || record.declined || record.returning) return null;
  if (loginKey(record.home) === loginKey(record.on)) return null;
  const why = failurePhrase(record.home.label, record.reason);
  return record.pending ? `${why}. Your next message goes to ${record.on.label}.` : `${why}. This chat is on ${record.on.label}.`;
}
