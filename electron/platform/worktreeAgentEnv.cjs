// A managed worktree's variables for the harness processes themselves, behind shared.worktrees.flow: a Claude Code session's environment, and a Codex thread's shell_environment_policy (one app-server serves every thread, so the variables travel with the thread).
const flags = require('./flags.cjs');

const FLAG = 'shared.worktrees.flow';

/** @typedef {(cwd: string) => Record<string, string | null>} CwdEnv */

/**
 * What a folder's variables are (platform/git.cjs's worktreeEnv, set by it as the pty layer's is): none where nothing is
 * set, as in the Host process, which bundles the harnesses and not the app's worktrees.
 * @type {CwdEnv}
 */
let cwdEnv = () => ({});
const setCwdEnv = (/** @type {CwdEnv} */ fn) => (cwdEnv = fn);

/**
 * The environment of a process that serves one chat in `cwd`: the worktree's variables set, and the ones that don't apply
 * there removed. Off, `env` itself.
 * @param {NodeJS.ProcessEnv | undefined} env what the process would get (undefined: the app's own)
 * @param {string | undefined} cwd
 * @returns {NodeJS.ProcessEnv | undefined}
 */
function sessionEnvFor(env, cwd) {
  if (!flags.isEnabled(FLAG)) return env;
  const out = { ...(env ?? process.env) };
  for (const [name, value] of Object.entries(cwdEnv(cwd ?? ''))) {
    if (value === null) delete out[name];
    else out[name] = value;
  }
  return out;
}

/**
 * A Codex thread/start, resume or fork with the worktree's variables added to the commands that thread runs. Dotted keys
 * set one variable each, so the user's own shell_environment_policy.set stays; an entry the caller set itself wins.
 * @param {any} params
 * @param {string | null | undefined} cwd the thread's folder
 */
function codexThreadEnv(params, cwd) {
  if (!flags.isEnabled(FLAG)) return params;
  const set = Object.entries(cwdEnv(cwd ?? '')).filter(([, value]) => value !== null);
  if (!set.length) return params;
  const config = { ...params?.config };
  for (const [name, value] of set) config[`shell_environment_policy.set.${name}`] ??= value;
  return { ...params, config };
}

/** Whether a resume must first find out the thread's folder: only when the variables are on and the folder is unknown. */
const needsFolderFor = (/** @type {string | null} */ known) => !known && flags.isEnabled(FLAG);

module.exports = { FLAG, setCwdEnv, sessionEnvFor, codexThreadEnv, needsFolderFor };
