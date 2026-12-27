// What the GitHub provider's page reads share: why gh couldn't answer, said by name, and reading its JSON defensively.
const { signInProblem, SIGN_IN } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');

/** @typedef {'signed_out' | 'no_cli' | 'not_found' | 'rate_limited' | 'unsupported' | 'failed'} Reason */
/** @typedef {{ ok: false, reason: Reason, error: string }} Refusal */

/** @returns {Refusal} */
const refuse = (/** @type {Reason} */ reason, /** @type {string} */ error) => ({
  ok: false,
  reason,
  error,
});

/**
 * Why gh couldn't answer, in words for the window; gh's own go to the log.
 * @param {{ code?: unknown, stdout: string, stderr: string }} r
 * @param {string} what
 * @param {string} [thing] what was asked for, in the window's words
 * @returns {Refusal}
 */
function ghRefusal(r, what, thing = 'this pull request') {
  if (r.code === 'ENOENT') return refuse('no_cli', 'GitHub CLI isn’t installed. Install gh, then retry.');
  const said = `${r.stderr}\n${r.stdout}`.trim();
  if (signInProblem(said)) return refuse('signed_out', SIGN_IN);
  if (/rate limit/i.test(said)) return refuse('rate_limited', 'GitHub is limiting requests right now. Try again in a few minutes.');
  if (/could not resolve to an? (repository|pullrequest|issue)|no (pull requests?|issues?) found|HTTP 404/i.test(said))
    return refuse('not_found', `GitHub can’t find ${thing}, or this account can’t see it.`);
  if (/too_large|diff exceeded|HTTP 406/i.test(said)) return refuse('failed', 'This diff is too large to show here. Open it on GitHub.');
  console.warn(`[codePages] ${what} failed: ${said}`);
  return refuse('failed', said ? 'GitHub CLI couldn’t read this. Try again.' : 'GitHub CLI did not answer. Try again.');
}

const record = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {any} */ (v) : null);
const str = (/** @type {unknown} */ v) => (typeof v === 'string' && v ? v : null);
const count = (/** @type {unknown} */ v) => (Number.isSafeInteger(v) && /** @type {number} */ (v) >= 0 ? /** @type {number} */ (v) : 0);
const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.map(record).filter(Boolean) : []);
const login = (/** @type {any} */ who) => str(record(who)?.login) ?? 'ghost';
/** Only a web link is ever offered to open. */
const link = (/** @type {unknown} */ v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

/** GitHub's JSON, or null (and a note in the log) for anything else. */
function parsed(/** @type {string} */ text, /** @type {string} */ what) {
  try {
    return JSON.parse(text);
  } catch (error) {
    noteIgnored(what, error);
    return null;
  }
}

module.exports = { refuse, ghRefusal, parsed, record, str, count, list, login, link };
