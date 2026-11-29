// A bounded, time-limited memo for code-host answers that do not change between polls (an account's identity, a membership, a commit's full hash, a diff's conflicts), so the PR monitor's reads stay inside a host's rate limit.
const { clock } = require('../ports/clock.cjs');

/**
 * @param {{ max?: number, ttl?: number }} [o] at most `max` answers, each kept `ttl` ms (Infinity: until pushed out)
 */
function createAnswerCache({ max = 500, ttl = Number.POSITIVE_INFINITY } = {}) {
  /** @type {Map<string, { at: number, value: Promise<any> }>} */
  const kept = new Map();
  return {
    /**
     * The answer kept for `key`, else `fn()`'s (a rejection is not kept, so the next call asks again).
     * @template T @param {string} key @param {() => Promise<T>} fn @returns {Promise<T>}
     */
    get(key, fn) {
      const hit = kept.get(key);
      if (hit && clock.now() - hit.at < ttl) return hit.value;
      const value = fn();
      kept.delete(key);
      kept.set(key, { at: clock.now(), value });
      if (kept.size > max) kept.delete(/** @type {string} */ (kept.keys().next().value));
      // the caller gets the rejection from `value`; here it only stops being the kept answer
      value.then(undefined, () => {
        if (kept.get(key)?.value === value) kept.delete(key);
      });
      return value;
    },
    clear: () => kept.clear(),
  };
}

module.exports = { createAnswerCache };
