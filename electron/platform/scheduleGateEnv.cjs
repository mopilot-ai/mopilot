// Where an "Only run if" command runs on this Mac: the same environment as a terminal tab here (the login shell's, with a PATH an app started from Finder would lack), never the bare one this process was started with. A Host runs it in what it gives its agents.
const shellEnv = require('./env.cjs');
const { runGate } = require('./scheduleGateRun.cjs');

/** The environment a command starts from: a terminal tab's (electron/platform/pty.cjs), without this app's own variables. */
function gateEnv() {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(shellEnv.childEnv())) if (v != null && !/^ELECTRON_/.test(k)) env[k] = String(v);
  return env;
}

/** Runs the command on this Mac in the task's folder: a scheduled time, an event, and the dialog's Test all start here, so they see the same. @param {string} command @param {string} cwd @param {Parameters<typeof runGate>[2]} [o] */
const runLocalGate = (command, cwd, o = {}) => runGate(command, cwd, { baseEnv: gateEnv(), ...o });

module.exports = { gateEnv, runLocalGate };
