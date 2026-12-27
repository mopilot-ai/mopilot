// What processes cost right now: one read of every process with memory and CPU per sample, and a process's total with everything it started.
const { noteIgnored } = require('../ignored.cjs');
const { coreCall } = require('./core.cjs');
const { descendantsOf } = require('./processTree.cjs');

/** @typedef {[pid: number, ppid: number, pgid: number, bytes: number, cpu: number]} UsageRow */
/** @typedef {{ bytes: number, cpu: number, processes: number }} Usage */

/**
 * A sampler of every process with its resident memory and CPU share, from the Rust core's `proc.usage` with no process
 * started. The share is the CPU time used since the sample before (0 on the first). A read that fails (noted) is empty;
 * Windows has no reader and lists processes with nothing.
 * @param {{ call?: (route: string) => Promise<any>, now?: () => number }} [o]
 */
function createSampler({ call = coreCall, now = () => performance.now() } = {}) {
  /** @type {Map<number, number>} */
  let before = new Map();
  let at = 0;
  /** @returns {Promise<UsageRow[]>} */
  return async function sample() {
    /** @type {number[][]} */
    let read;
    try {
      read = await call('proc.usage');
    } catch (error) {
      noteIgnored('read what processes cost', error);
      return [];
    }
    const time = now();
    const passed = at ? time - at : 0;
    const rows = read.map(([pid, ppid, pgid, bytes, cpuMs]) => {
      const used = passed > 0 && before.has(pid) ? Math.max(0, cpuMs - /** @type {number} */ (before.get(pid))) : 0;
      return /** @type {UsageRow} */ ([pid, ppid, pgid, bytes, passed > 0 ? (used / passed) * 100 : 0]);
    });
    before = new Map(read.map((row) => [row[0], row[4]]));
    at = time;
    return rows;
  };
}

/**
 * What these processes and everything they started cost together, each process once. Null when none of them is listed
 * (gone, or no list): the row then shows no figures.
 * @param {UsageRow[]} rows @param {(number | undefined | null)[]} roots @returns {Usage | null}
 */
function treeUsage(rows, roots) {
  const table = /** @type {any} */ (rows);
  const pids = new Set();
  for (const root of roots) {
    if (!root) continue;
    pids.add(root);
    for (const pid of descendantsOf(table, root).keys()) pids.add(pid);
  }
  // a process whose memory can't be read (Windows, or gone) counts as not listed
  const mine = rows.filter((row) => pids.has(row[0]) && row[3] > 0);
  if (!mine.length) return null;
  return {
    bytes: mine.reduce((sum, row) => sum + row[3], 0),
    cpu: mine.reduce((sum, row) => sum + row[4], 0),
    processes: mine.length,
  };
}

module.exports = { createSampler, treeUsage };
