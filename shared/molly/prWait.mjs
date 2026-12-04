// A bot's pull-request wait, decided in code: what was seen when the wait began, and the one change that wakes the bot first (merged or closed, a new merge conflict, CI finishing, new review feedback, or the deadline). Pure; the service reads the pull request and sends the wake.

/** How long a pull-request wait lasts when no deadline was given. */
export const PR_WAIT_DEFAULT_MS = 2 * 3_600_000;
/** The longest deadline a pull-request wait may have. */
export const PR_WAIT_MAX_MS = 7 * 24 * 3_600_000;
/** Fix attempts a bot makes on one pull request before it asks its owner. */
export const PR_FIX_ATTEMPTS = 2;

const feedbackKeys = (read) =>
  (Array.isArray(read?.events) ? read.events : [])
    .filter((e) => typeof e?.key === 'string' && !/^Failing check:|merge conflicts/.test(String(e.text ?? '')))
    .map((e) => e.key);

/** What a wait remembers of a pull request, to compare the next look with. */
export function prBaseline(read) {
  return {
    head: read.head,
    state: read.state,
    pending: Number(read.pending) || 0,
    conflict: read.mergeable === 'CONFLICTING',
    feedback: feedbackKeys(read),
  };
}

/**
 * The first change since `baseline` that wakes the bot, or null. Order: closed or merged, then a new conflict, then CI
 * finishing on the head, then new feedback.
 * @returns {{ kind: 'merged' | 'closed' | 'conflict' | 'checks_passed' | 'checks_failed' | 'feedback', text: string } | null}
 */
export function prChange(baseline, read) {
  if (read.state === 'MERGED') return { kind: 'merged', text: 'It was merged.' };
  if (read.state === 'CLOSED') return { kind: 'closed', text: 'It was closed without merging.' };
  const conflict = read.mergeable === 'CONFLICTING';
  if (conflict && (!baseline.conflict || baseline.head !== read.head)) return { kind: 'conflict', text: 'It has a merge conflict.' };
  const finished = (Number(read.checks) || 0) > 0 && (Number(read.pending) || 0) === 0;
  if (finished && (baseline.pending > 0 || baseline.head !== read.head)) {
    return read.checksPassed
      ? { kind: 'checks_passed', text: 'Its checks finished and passed.' }
      : { kind: 'checks_failed', text: `Its checks finished; ${Number(read.failed) || 0} failed.` };
  }
  const seen = new Set(baseline.feedback ?? []);
  const fresh = feedbackKeys(read).filter((k) => !seen.has(k));
  if (fresh.length) return { kind: 'feedback', text: `It has ${fresh.length} new review comment${fresh.length === 1 ? '' : 's'}.` };
  return null;
}

/** A pull request's short name: owner/repo#n, or the URL when it is not one GitHub names that way. */
export function prName(url) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(String(url ?? ''));
  return m ? `${m[1]}/${m[2]}#${m[3]}` : String(url ?? '');
}
