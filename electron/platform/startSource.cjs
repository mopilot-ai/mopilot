// What a chat can start from, as the branch picker's search names it: a pull request or issue of the folder's origin repository through its code-host provider (`#12`, or either's link), a Linear issue (ENG-12, or its link) when Linear is connected, or a Jira issue (its link) when Jira is.
const { startRef } = require('../../shared/startRef.mjs');
const { providerOfFolder, unsupportedUrl } = require('./codeHost/index.cjs');

/** @typedef {import('./prCreate.cjs').Run} Run */

/** Main's Linear connection (ipc/linear.cjs sets it), or null before it is. */
let linear = /** @type {{ find(text: unknown, o?: { withText?: boolean }): Promise<any> } | null} */ (null);
const setLinear = (/** @type {typeof linear} */ l) => (linear = l);
/** Main's Jira connection (ipc/jira.cjs sets it), or null before it is; the Jira tools read it per call. */
let jira = /** @type {any} */ (null);
const setJira = (/** @type {any} */ j) => (jira = j);
const currentJira = () => jira;

/**
 * The pull request or issue `text` names in `cwd`'s origin repository, or why not; the folder's code host resolves it.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} text
 */
async function findStartSource(run, cwd, text) {
  const ref = startRef(text);
  if (!ref) {
    // a link on a host MoPilot recognizes but cannot read says so, not that the reference was mistyped
    const unsupported = unsupportedUrl(text);
    return { ok: false, error: unsupported ?? 'Type # and a number, or paste a pull request’s or an issue’s link.' };
  }
  if (ref.kind === 'linear') return linear ? linear.find(text) : { ok: false, error: 'Linear isn’t ready yet. Try again in a moment.' };
  if (ref.kind === 'jira') return jira ? jira.find(text) : { ok: false, error: 'Jira isn’t ready yet. Try again in a moment.' };
  const at = await providerOfFolder(run, cwd);
  return at.host.findStartSource(at.run, cwd, ref, text);
}

/** The Linear connection main registered, or null before then (the Linear tools read it per call). */
const currentLinear = () => linear;

module.exports = { findStartSource, setLinear, currentLinear, setJira, currentJira };
