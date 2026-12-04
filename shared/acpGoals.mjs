// Pure ACP managed-goal helpers shared by main (electron/harness/acp/goals.cjs) and tests: prompt instructions, verdict parsing, and round transitions.
import { CLAUDE_GOAL_EXTRA_ROUNDS, CLAUDE_GOAL_ROUND_LIMIT } from './claudeGoals.mjs';

export const ACP_GOAL_ROUND_LIMIT = CLAUDE_GOAL_ROUND_LIMIT;
export const ACP_GOAL_EXTRA_ROUNDS = CLAUDE_GOAL_EXTRA_ROUNDS;

const MET_RE = /^\[GOAL_MET\]$/i;
const IMPOSSIBLE_RE = /^\[GOAL_IMPOSSIBLE(?::\s*(.*?))?\]$/i;
const BLOCKED_RE = /^\[GOAL_BLOCKED(?::\s*(.*?))?\]$/i;
const CONTINUE_RE = /^\[GOAL_CONTINUE(?::\s*(.*?))?\]$/i;

/** Strip surrounding inline code fences or backticks around a single marker line. */
const unwrapLine = (line) =>
  line
    .trim()
    .replace(/^`+|`+$/g, '')
    .trim();

/**
 * Parse the agent's last reply line for a MoPilot goal verdict marker.
 * Scans from the last non-empty line upward so the final verdict wins; absent a marker, continues the loop.
 * @param {string | null | undefined} text
 * @returns {{ kind: 'met' } | { kind: 'impossible' | 'blocked' | 'continue', reason: string | null }}
 */
export function parseAcpGoalVerdict(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map(unwrapLine)
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (MET_RE.test(line)) return { kind: 'met' };
    const imp = IMPOSSIBLE_RE.exec(line);
    if (imp) return { kind: 'impossible', reason: imp[1]?.trim() || null };
    const blk = BLOCKED_RE.exec(line);
    if (blk) return { kind: 'blocked', reason: blk[1]?.trim() || null };
    const cont = CONTINUE_RE.exec(line);
    if (cont) return { kind: 'continue', reason: cont[1]?.trim() || null };
  }
  return { kind: 'continue', reason: null };
}

/** Instructions sent ahead of the first turn of a MoPilot-managed ACP goal. */
export function acpGoalStartPrefix(objective) {
  return [
    '[MoPilot Goal Mode]',
    `Goal: ${objective}`,
    'Work autonomously toward this goal and verify your work before finishing.',
    'End your reply with one status line:',
    '- [GOAL_MET] when the goal is completely achieved and verified',
    '- [GOAL_IMPOSSIBLE: <reason>] if the goal cannot be met',
    '- [GOAL_BLOCKED: <reason>] if user input or an external decision is required',
    '- [GOAL_CONTINUE: <next step>] if more work remains (MoPilot will automatically send the next round)',
  ].join('\n');
}

/**
 * Prompt sent by MoPilot for each automatic continuation round.
 * @param {string} objective
 * @param {number} round
 * @param {number | null} limit
 * @param {string | null} [lastReason]
 */
export function acpGoalContinuePrompt(objective, round, limit, lastReason = null) {
  const cap = limit != null ? `${round}/${limit}` : `${round}`;
  const note = lastReason ? `\nPrevious round note: ${lastReason}` : '';
  return [
    `Continue pursuing the goal (round ${cap}): ${objective}${note}`,
    'Check what remains, make progress, and verify before finishing.',
    'End your reply with [GOAL_MET], [GOAL_IMPOSSIBLE: <reason>], [GOAL_BLOCKED: <reason>], or [GOAL_CONTINUE: <next step>].',
  ].join('\n');
}

/** Fresh active goal snapshot for a MoPilot-managed ACP goal. */
export function acpGoalFresh(chatId, objective, now, limit = ACP_GOAL_ROUND_LIMIT) {
  return {
    threadId: chatId,
    objective,
    status: 'active',
    tokenBudget: null,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    createdAt: now,
    updatedAt: now,
    claude: { iterations: 0, lastReason: null, limit },
  };
}

/** Compute elapsed wall seconds from createdAt to now. */
const elapsedOf = (goal, now) => (Number.isFinite(goal.createdAt) ? Math.max(0, Math.round(now - goal.createdAt)) : 0);

/**
 * Advance a MoPilot-managed ACP goal after a completed turn.
 * Returns the updated snapshot and whether MoPilot should enqueue another continuation round.
 */
export function acpGoalAfterTurn(goal, verdict, now) {
  if (!goal || goal.status !== 'active') return { goal: undefined, continueLoop: false };
  const c = goal.claude ?? { iterations: 0, lastReason: null, limit: ACP_GOAL_ROUND_LIMIT };
  const iterations = c.iterations + 1;
  const timeUsedSeconds = elapsedOf(goal, now);
  const base = { ...goal, updatedAt: now, timeUsedSeconds };
  if (verdict.kind === 'met') {
    const { stopReason: _s, ...clean } = base;
    return {
      goal: { ...clean, status: 'complete', claude: { ...c, iterations, lastReason: null } },
      continueLoop: false,
    };
  }
  if (verdict.kind === 'impossible') {
    return {
      goal: {
        ...base,
        status: 'stopped',
        stopReason: { kind: 'impossible', detail: verdict.reason ?? null },
        claude: { ...c, iterations, lastReason: verdict.reason ?? c.lastReason },
      },
      continueLoop: false,
    };
  }
  if (verdict.kind === 'blocked') {
    const { stopReason: _s, ...clean } = base;
    return {
      goal: { ...clean, status: 'blocked', claude: { ...c, iterations, lastReason: verdict.reason ?? c.lastReason } },
      continueLoop: false,
    };
  }
  const lastReason = verdict.reason ?? c.lastReason;
  if (c.limit != null && iterations >= c.limit) {
    const { stopReason: _s, ...clean } = base;
    return {
      goal: { ...clean, status: 'budgetLimited', claude: { ...c, iterations, lastReason } },
      continueLoop: false,
    };
  }
  return {
    goal: { ...base, claude: { ...c, iterations, lastReason } },
    continueLoop: true,
  };
}

/** Update a goal's objective in place while keeping its status and round progress. */
export function acpGoalEdit(goal, objective, now) {
  const next = String(objective ?? '').trim();
  if (!goal || goal.status === 'complete' || !next) return null;
  return { ...goal, objective: next, updatedAt: now };
}
