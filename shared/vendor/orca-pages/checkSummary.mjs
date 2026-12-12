// Copied from Orca (MIT, see LICENSE-ORCA and manifest.json): the one verdict for a check, and how a list of checks rolls up.

// Skipped means not applicable; count it passing everywhere.
const PASSED_CONCLUSIONS = new Set(['success', 'skipped']);
// These fail the head. GitHub `action_required` is absent: it waits on a person.
const FAILED_CONCLUSIONS = new Set(['failure', 'error', 'startup_failure', 'timed_out', 'cancelled']);

/** The single verdict for one check; every check surface goes through it. */
export function classifyCheckOutcome(check) {
  const conclusion = (check.conclusion ?? '').toLowerCase();
  const status = (check.status ?? '').toLowerCase();
  if (FAILED_CONCLUSIONS.has(conclusion)) return 'failed';
  // action_required (e.g. a workflow awaiting approval) has not run yet; it blocks merge like a running check.
  if (conclusion === 'action_required') return 'pending';
  if (PASSED_CONCLUSIONS.has(conclusion)) return 'passed';
  // anything that has not reached a terminal status is still running, whatever it calls itself
  if (conclusion === 'pending' || status !== 'completed') return 'pending';
  return 'neutral';
}

/** Rolls up counted outcomes; passing checks win over neutral ones so one neutral cannot demote a green pull request. */
export function resolveCheckState(counts) {
  if (counts.total === 0) return 'none';
  if (counts.failed > 0) return 'failure';
  if (counts.pending > 0) return 'pending';
  return counts.passed > 0 ? 'success' : 'neutral';
}

export function summarizeChecks(checks) {
  const counts = {
    total: checks.length,
    passed: 0,
    failed: 0,
    pending: 0,
    neutral: 0,
  };
  for (const check of checks) counts[classifyCheckOutcome(check)] += 1;
  return { state: resolveCheckState(counts), ...counts };
}
