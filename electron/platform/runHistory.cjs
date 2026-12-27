// A task's run history as main answers it (the Scheduled page, `list_task_runs`, a phone): newest first, the runs its "Only run if" check skipped in a row folded into one row, and so is the same failure in a row, and the newest row says how long it has been since a run started. The ledger's files keep the exit codes; what leaves here is words.
const { foldKey, foldStart } = require('../../shared/scheduleGate.mjs');
const { KEEP_SKIPS } = require('./runLedger.cjs');

/** A run that started (or is starting, or stopped at an approval), as opposed to a skip or a failure to start. */
const STARTED = new Set(['starting', 'started', 'needs-approval']);

/**
 * @param {{ each: (taskId: string) => AsyncIterable<any>, keepSkips?: number }} ledger
 * @param {string} taskId
 * @param {number} [limit] how many rows
 * @returns {Promise<any[]>} rows newest first; each has `count` (runs folded into it); the newest row, when the check skipped it, has `lastStartedAt` (when the last run that started was, or null if none has: counted over everything the ledger kept, not the newest few) and `atLeast` when the count reached what the ledger keeps
 */
async function taskHistory(ledger, taskId, limit = 20) {
  /** @type {any[]} */
  const rows = [];
  /** @type {string | null} */
  let key = null;
  let building = true;
  let lastStartedAt = /** @type {number | null} */ (null);
  for await (const record of ledger.each(taskId)) {
    if (lastStartedAt === null && STARTED.has(record.status)) lastStartedAt = Number(record.scheduledFor);
    if (building) {
      const next = foldKey(record);
      const row = rows.at(-1);
      if (row && next !== null && next === key) row.count += 1;
      else if (rows.length >= limit) building = false;
      else {
        rows.push(foldStart(record));
        key = next;
      }
    }
    // the rows are done; only the time of the last run that started is still looked for, and only for a newest row the check skipped
    if (!building && (lastStartedAt !== null || !rows[0]?.gate)) break;
  }
  const head = rows[0];
  if (head?.gate) {
    head.lastStartedAt = lastStartedAt;
    if (head.count >= (ledger.keepSkips ?? KEEP_SKIPS)) head.atLeast = true;
  }
  return rows;
}

module.exports = { taskHistory };
