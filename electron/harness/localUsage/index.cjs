// Basic-tier local usage readers, found by name (localUsage/<id>.cjs): what a harness itself counted on this computer
// over the last days, terminal sessions included. Shown beside the plan; never added to MoPilot's own estimated cost.

/**
 * @typedef {{ state: 'success', days: number, tokens: number, costUsd: number | null }
 *   | { state: 'unavailable', reason: string }
 *   | { state: 'error', reason: string }} LocalReading
 *   costUsd: what the harness itself reports as cost, null when it reports none
 * @typedef {{ read: (ctx: import('../planUsage/common.cjs').ReadContext) => Promise<LocalReading> }} LocalReader
 */

/**
 * The local usage reader for harness `id`, or null when it has none.
 * @param {string} id @param {(m: string) => unknown} [req]
 * @returns {LocalReader | null}
 */
function localReaderFor(id, req = require) {
  if (!/^[a-z][a-z0-9-]*$/.test(id) || id === 'index') return null;
  try {
    return /** @type {LocalReader} */ (req(`./${id}.cjs`));
  } catch (e) {
    // only the reader itself missing: a dependency of one that is missing is a fault
    const first = String(/** @type {Error} */ (e)?.message).split('\n')[0];
    if (/** @type {{ code?: string }} */ (e)?.code === 'MODULE_NOT_FOUND' && first.includes(`'./${id}.cjs'`)) return null;
    throw e;
  }
}

module.exports = { localReaderFor };
