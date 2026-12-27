// Asks a machine to run a task's "Only run if" command in the task's folder there (`host.scheduleGateCheck`): for a run this Mac starts on that machine, and for the dialog's Test. Never answers for a machine it can't ask; the reason is the error.
const { clock } = require('../platform/ports/clock.cjs');

/** How long a machine gets to answer: one with no chat open has no connection yet, so the check makes it. */
const CONNECT_MS = 15_000;

/** Whether the machine's connection is up, made now when it is not. @param {{ connect: () => Promise<unknown> }} host @returns {Promise<boolean>} */
async function reached(host) {
  /** @type {any} */
  let timer;
  const late = new Promise((resolve) => {
    timer = clock.setTimeout(() => resolve(false), CONNECT_MS);
  });
  const made = Promise.resolve()
    .then(() => host.connect())
    .then(
      () => true,
      () => false,
    );
  try {
    return /** @type {boolean} */ (await Promise.race([made, late]));
  } finally {
    clock.clearTimeout(timer);
  }
}

/**
 * @param {() => any} machines main's `live.machineChats` (unset while Host is not wired)
 * @returns {(hostId: string, req: { command: string, cwd: string, task?: string }) => Promise<{ kind: string, exitCode: number | null, output: string, message?: string }>}
 */
function machineGateOf(machines) {
  return async (hostId, req) => {
    const m = machines();
    const row = m?.rowOf(hostId);
    const host = m?.hostFor(hostId);
    if (!row || !host) throw new Error('This machine isn’t in your list any more');
    const name = String(row.name ?? 'This machine');
    // a Host that predates the check would not know the method
    if (row.scheduleGate !== true || typeof host.scheduleGateCheck !== 'function') throw new Error(`${name} can’t check “Only run if” yet`);
    if (!(await reached(host))) throw new Error(`${name} can’t be reached`);
    try {
      return await host.scheduleGateCheck(req);
    } catch (error) {
      throw new Error(`${name} didn’t answer the check: ${String(/** @type {Error} */ (error)?.message ?? error)}`);
    }
  };
}

module.exports = { machineGateOf };
