// Which pull request monitor rows the minute's sweep leaves alone, and the last answer of a merged or closed one kept with its row.
/** How long a closed pull request rests before the sweep reads it again: it can be reopened. A merged one stays merged. */
const CLOSED_REST_MS = 60 * 60_000;

/** A follow-up, a delivery or Merge when green still waits on the row, so it is read every minute. */
const owed = (/** @type {any} */ row) => !!(row.mergeWhenGreen || row.continuation || row.claim !== null || row.wakePending === true);

/**
 * Whether the sweep can leave a row whose pull request is done: merged (it stays merged) or closed a short while ago,
 * nothing owed, and the last read did not fail (so an error clears itself).
 * @param {any} row @param {any} status @param {number} now
 */
function settled(row, status, now) {
  if (!status?.pr || status.error || owed(row)) return false;
  if (status.pr.state === 'MERGED') return true;
  if (status.pr.state !== 'CLOSED') return false;
  const age = now - row.last?.at;
  return age >= 0 && age < CLOSED_REST_MS;
}

/** The answer a stored row carries, if it is one this process can show; anything else is read again. */
function savedStatus(/** @type {any} */ row) {
  const last = row.last;
  const state = last?.pr?.state;
  if ((state !== 'MERGED' && state !== 'CLOSED') || !Number.isFinite(last.at) || typeof last.message !== 'string') return null;
  return { pr: last.pr, message: last.message, error: null };
}

/**
 * The row with what a read found: a done pull request's answer is kept (its events are for Auto-fix, which acts on an
 * open one only), an open one's forgotten. Null when the stored row already says it.
 * @param {any} row @param {any} status @param {number} now
 */
function remembered(row, status, now) {
  const { last, ...rest } = row;
  const state = status.pr.state;
  if (state !== 'MERGED' && state !== 'CLOSED') return last ? rest : null;
  const next = { pr: { ...status.pr, events: [] }, message: status.message };
  // a closed one's time says how long it rests; a merged one is written once
  if (state === 'MERGED' && JSON.stringify({ ...next, at: last?.at }) === JSON.stringify(last)) return null;
  return { ...rest, last: { ...next, at: now } };
}

module.exports = { CLOSED_REST_MS, owed, settled, savedStatus, remembered };
