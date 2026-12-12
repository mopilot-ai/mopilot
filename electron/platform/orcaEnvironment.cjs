// What a repository's orca.yaml adds to its environment when no other config supplies scripts: the scripts the user approved to run, and the ones still waiting for that.
const path = require('node:path');
const flags = require('./flags.cjs');
const { scripts, scriptHash } = require('./worktreeScripts.cjs');
const { parseOrcaScripts } = require('../../shared/vendor/orca-worktrees/orcaScripts.mjs');

const ORCA_FILE = 'orca.yaml';

/** @typedef {{ script: string, hash: string, changed: boolean }} PendingScript `changed`: an earlier version was approved */
/** @typedef {{ setup?: PendingScript, cleanup?: PendingScript }} PendingScripts */

/**
 * The fields orca.yaml sets on a resolved environment, from what reading it gave. Nothing without the file, without a
 * script in it, or with the worktree flow off. A script nobody approved is never in `setup` or `cleanup`, so whoever runs
 * those runs only what was allowed.
 * @param {string} repo
 * @param {{ text: string } | { reason: string } | null} read
 * @param {string} [project] whose approvals count, when `repo` is a checkout of it elsewhere
 */
function orcaEnvironment(repo, read, project = repo) {
  if (!read || !flags.isEnabled('shared.worktrees.flow')) return {};
  const file = path.join(repo, ORCA_FILE);
  const parsed = 'text' in read ? parseOrcaScripts(read.text) : { ok: /** @type {const} */ (false), reason: read.reason };
  if (!parsed.ok) return { source: /** @type {const} */ ('orca'), files: [file], notice: `Couldn't read ${file}: ${parsed.reason}` };
  if (!parsed.setup && !parsed.archive) return {};
  /** @type {{ setup: string, cleanup: string }} */
  const run = { setup: '', cleanup: '' };
  /** @type {PendingScripts} */
  const pending = {};
  for (const [kind, script] of /** @type {const} */ ([
    ['setup', parsed.setup],
    ['cleanup', parsed.archive],
  ])) {
    if (!script) continue;
    if (scripts.isApproved(project, kind, script)) run[kind] = script;
    else pending[kind] = { script, hash: scriptHash(script), changed: scripts.approvedBefore(project, kind) };
  }
  return { source: /** @type {const} */ ('orca'), files: [file], ...run, pending };
}

module.exports = { orcaEnvironment, ORCA_FILE };
