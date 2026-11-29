// The line a chat keeps when its goal ends while it was running, on either first-class harness: achieved, impossible,
// stopped by an error, or paused at a limit, with the time, checks and tokens the harness reported. Main writes it as a
// chat note (electron/session/goalOutcomeNotes.cjs); a pause the user asked for, a set or a clear writes none.

/** "35s", "42m 10s", "2h 5m": the goal's running time, kept short. */
export function goalDurationText(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/** "980", "340k", "1.2M": a token count as the goal card shows it. */
export function goalTokensText(n) {
  if (n >= 999_500) return `${trim(n / 1e6)}M`;
  if (n >= 1e3) return `${trim(n / 1e3)}k`;
  return String(Math.round(n));
}
const trim = (x) => (x >= 100 ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ''));

/** The time, checks and tokens a goal reported, each only when it has one. */
export function goalFacts(goal) {
  const out = [];
  if (goal.timeUsedSeconds > 0) out.push(goalDurationText(goal.timeUsedSeconds));
  const checks = goal.claude?.iterations ?? 0;
  if (checks > 0) out.push(checks === 1 ? '1 check' : `${checks} checks`);
  if (goal.tokensUsed > 0) out.push(`${goalTokensText(goal.tokensUsed)} tokens`);
  return out;
}

function headline(goal) {
  const reason = goal.stopReason;
  switch (goal.status) {
    case 'complete':
      return 'Goal achieved';
    case 'stopped':
      if (reason?.kind === 'impossible') return reason.detail ? `Goal can't be met: ${reason.detail}` : "Goal can't be met";
      // the CLI's own warning line ("Goal cleared after an unrecoverable error …") already says so in the chat
      if (reason?.kind === 'error') return null;
      return 'Goal stopped before it was met';
    case 'blocked':
      return 'Goal blocked';
    case 'budgetLimited':
      return goal.claude ? "Goal paused at MoPilot's round limit" : 'Goal paused · Token budget reached';
    case 'usageLimited':
      return 'Goal paused · Usage limit reached';
    default:
      return null;
  }
}

/**
 * The note for a goal that was running and is not any more, or null: none for a pause the user asked for, a goal set
 * or cleared, or one that was not running before.
 * @param {import('./model/store').ChatGoal | null | undefined} prev
 * @param {import('./model/store').ChatGoal | null | undefined} next
 */
export function goalOutcomeText(prev, next) {
  if (prev?.status !== 'active' || !next || next.status === 'active') return null;
  const head = headline(next);
  return head ? [head, ...goalFacts(next)].join(' · ') : null;
}
