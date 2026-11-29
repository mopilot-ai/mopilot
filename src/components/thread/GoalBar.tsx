// The goal's pill above the composer and the card it opens. Controls follow what the harness can do; the ones Sage holds
// itself (Claude's pause and round limit) say so.
import { useEffect, useRef, useState } from 'react';
import { CirclePause, CirclePlay, Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { pauseGoal, resumeGoal, clearGoal, extendGoal, editGoal } from '../../store/actions';
import { toast, toastFailure } from '../../store/core';
import { isEnter, busyField } from '../../lib/focus';
import { focusAfterPlacement } from '../../lib/placedFocus';
import { canResumeGoal, goalBudgetLabel, goalStatusLabel } from '../../lib/codexGoals';
import {
  CLAUDE_GOAL_EXTRA_ROUNDS,
  canExtendClaudeGoal,
  canResumeClaudeGoal,
  claudeGoalDetail,
  claudeGoalStatusText,
} from '../../lib/claudeGoals';
import { useSessions } from '../../store/session/useSession';
import { goalBarDetail } from '../../lib/goalBarDetail';
import type { ChatGoal } from '../../store/types';
import { errorText } from '../../lib/ignored';
import { formatDuration, formatTokens } from '../../lib/format';
import type { GoalClock } from '../../lib/goalClock';
import { useGoalElapsed } from '../../lib/useGoalElapsed';
import { Popover } from '../ui/Popover';

const PAUSED_AT_QUIT = 'Paused when MoPilot quit';

/** A stopped goal's status when the harness said why it stopped short. */
function stopStatus(goal: ChatGoal): string | null {
  if (goal.status !== 'stopped' || !goal.stopReason) return null;
  return goal.stopReason.kind === 'impossible' ? "Can't be met" : 'Stopped after an error';
}

/** The status label, detail line and which buttons to draw, from the goal alone. */
export function goalBarView(goal: ChatGoal) {
  const claude = !!goal.claude;
  return {
    status: stopStatus(goal) ?? (claude ? claudeGoalStatusText(goal) : goal.pausedAtQuit ? PAUSED_AT_QUIT : goalStatusLabel(goal.status)),
    detail: goalBarDetail(goal, { codex: goalBudgetLabel, claude: claudeGoalDetail }),
    canPause: goal.status === 'active',
    // at Sage's round limit the bar offers "10 more rounds" instead of a plain Resume
    canExtend: claude && canExtendClaudeGoal(goal),
    canResume: claude ? canResumeClaudeGoal(goal) && !canExtendClaudeGoal(goal) : canResumeGoal(goal),
    canEditObjective: !claude && goal.status !== 'complete',
  };
}

/** A met goal leaves the pill on every harness: the line its end left in the chat says so (electron/session/goalOutcomeNotes.cjs). */
export const goalShown = (goal: ChatGoal | null | undefined): goal is ChatGoal => !!goal && goal.status !== 'complete';

/** Keep seconds visible even after an hour, so a long-running goal still visibly ticks. */
function goalDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const duration = formatDuration(whole * 1000);
  return whole < 3600 ? duration : `${duration} ${whole % 60}s`;
}

/** A goal that stopped at a limit or short of its condition, which the user has to act on: drawn in the limit tone. */
const SHORT: ReadonlySet<ChatGoal['status']> = new Set(['budgetLimited', 'blocked', 'usageLimited']);
const atLimit = (goal: ChatGoal) => SHORT.has(goal.status) || !!goal.stopReason;

/**
 * The pill's short progress, never the words "Goal" or "Active" (a shown goal is the chat's goal): a running goal's
 * time on every harness, as Claude Code's own indicator and Codex show it (a Claude goal's rounds are in the card),
 * else where it stopped. `tone` mutes the icon of a goal that is not running and marks one that stopped short.
 */
export function goalPillView(
  goal: ChatGoal,
  timeUsedSeconds = goal.timeUsedSeconds || 0,
): { text: string; tone: 'running' | 'muted' | 'limit'; label: string } {
  if (goal.status === 'active') {
    const elapsed = goalDuration(timeUsedSeconds);
    return { text: elapsed, tone: 'running', label: `Goal, running for ${elapsed}` };
  }
  const text = canExtendClaudeGoal(goal) ? 'Round limit reached' : goal.status === 'paused' ? 'Paused' : goalBarView(goal).status;
  return { text, tone: atLimit(goal) ? 'limit' : 'muted', label: `Goal, ${text}` };
}

/**
 * The card's muted line: how long the goal ran, a Claude goal's rounds or who holds it, a Codex goal's stop, and the
 * tokens used when no budget line says them.
 */
export function goalCardSummary(goal: ChatGoal, timeUsedSeconds = goal.timeUsedSeconds): string | null {
  const elapsed = timeUsedSeconds > 0 ? `${goalDuration(timeUsedSeconds)} elapsed` : null;
  const tokens = goal.tokensUsed > 0 && goal.tokenBudget == null ? `${formatTokens(goal.tokensUsed)} tokens used` : null;
  const first = goal.claude ? claudeGoalDetail(goal) : goal.status === 'active' ? null : goalBarView(goal).status;
  return [first, elapsed, tokens].filter(Boolean).join(' · ') || null;
}

/** The card's line on why the goal stopped short, or the goal check's last word while it runs. */
export function goalCardReason(goal: ChatGoal): string | null {
  if (goal.stopReason?.detail)
    return goal.stopReason.kind === 'impossible' ? `Why: ${goal.stopReason.detail}` : `Error: ${goal.stopReason.detail}`;
  if (goal.stopReason?.kind === 'error') return 'Resume to set the goal again';
  return goal.claude?.lastReason ? `Last check: ${goal.claude.lastReason}` : null;
}

function GoalIcon() {
  return (
    <svg
      className="goal-icon"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.8 10.2a9 9 0 1 1-7-7M16.6 11a5 5 0 1 1-3.6-3.6M12 12l8-8m-5 0h5v5" />
    </svg>
  );
}

/** The goal's pill: its progress, the objective on hover, and a click opens the goal card above it. */
export function GoalPill({
  threadId,
  goal,
  clock,
  open,
  onOpenChange,
}: {
  threadId: string;
  goal: ChatGoal;
  clock: GoalClock | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const timeUsedSeconds = useGoalElapsed(threadId, goal, clock);
  const pill = goalPillView(goal, timeUsedSeconds);
  return (
    <>
      <button
        ref={setAnchor}
        className="goal-pill"
        data-tone={pill.tone}
        title={open ? undefined : goal.objective}
        aria-label={pill.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <GoalIcon />
        <span className="goal-pill-text">{pill.text}</span>
      </button>
      <Popover
        anchor={anchor}
        open={open}
        onClose={() => {
          onOpenChange(false);
          // the card is in its own layer: Escape or an outside press gives the keyboard back to the pill
          anchor?.focus();
        }}
        placement="top-start"
        offset={8}
      >
        <GoalCard key={`${threadId}:${goal.createdAt}`} threadId={threadId} goal={goal} timeUsedSeconds={timeUsedSeconds} />
      </Popover>
    </>
  );
}

function GoalCard({ threadId, goal, timeUsedSeconds }: { threadId: string; goal: ChatGoal; timeUsedSeconds: number }) {
  const [objective, setObjective] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const v = goalBarView(goal);
  const summary = goalCardSummary(goal, timeUsedSeconds);
  const reason = goalCardReason(goal);
  const budget = goalBudgetLabel(goal);
  // the card renders at the end of the page, so the keyboard moves into it when it opens
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => focusAfterPlacement(ref.current!), []);
  return (
    <div ref={ref} className="goal-card" role="dialog" aria-label="Goal" tabIndex={-1}>
      <div className="goal-card-head">
        <span className="goal-card-title">Goal</span>
        <div className="goal-actions">
          {v.canPause && (
            <button
              className="icon-btn goal-control"
              aria-label="Pause"
              title="Pause goal"
              onClick={() => pauseGoal(threadId).catch(toastFailure("Couldn't pause the goal"))}
            >
              <CirclePause size={14} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          {v.canResume && (
            <button
              className="icon-btn goal-control"
              aria-label="Resume"
              title="Resume goal"
              onClick={() => resumeGoal(threadId).catch(toastFailure("Couldn't resume the goal"))}
            >
              <CirclePlay size={14} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          {v.canExtend && (
            <button
              className="icon-btn goal-control"
              aria-label={`${CLAUDE_GOAL_EXTRA_ROUNDS} more rounds`}
              title={`${CLAUDE_GOAL_EXTRA_ROUNDS} more rounds`}
              onClick={() => extendGoal(threadId).catch(toastFailure("Couldn't add rounds to the goal"))}
            >
              <Plus size={14} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          <button
            className="icon-btn goal-control"
            aria-label="Clear"
            title="Clear goal"
            disabled={saving}
            onClick={() => clearGoal(threadId).catch(toastFailure("Couldn't clear the goal"))}
          >
            <Trash2 size={14} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </div>
      {objective !== null ? (
        <form
          className="goal-objective-edit"
          // keys typed here are the editor's, not the composer's or the chat's (Escape closes the card itself)
          onKeyDown={(e) => e.stopPropagation()}
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving || !objective.trim()) return;
            setSaving(true);
            try {
              if (await editGoal(threadId, objective.trim())) setObjective(null);
            } catch (e) {
              toast(`Couldn't edit goal: ${errorText(e)}`, 'error');
            } finally {
              setSaving(false);
            }
          }}
        >
          <textarea
            className="text-input"
            aria-label="Goal objective"
            autoFocus
            rows={2}
            value={objective}
            {...busyField(saving)}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => {
              if (isEnter(e) && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="goal-objective-actions">
            <button className="link-btn" type="submit" disabled={saving || !objective.trim()}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button className="link-btn" type="button" disabled={saving} onClick={() => setObjective(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="goal-card-objective">
          <span className="goal-objective" title={goal.objective}>
            {goal.objective}
          </span>
          {v.canEditObjective && (
            <button
              className="icon-btn goal-control goal-edit"
              aria-label="Edit goal"
              title="Edit goal"
              onClick={() => setObjective(goal.objective)}
            >
              <Pencil size={13} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {summary && <div className="goal-card-summary">{summary}</div>}
      {reason && <div className="goal-card-summary goal-card-reason">{reason}</div>}
      {budget && <div className="goal-budget">{budget}</div>}
    </div>
  );
}

/**
 * A chat row's marker in the sidebar: the chat has a goal that is not finished (only for chats this window already
 * follows), in the pill's tone: running, stopped by the user, or stopped short and waiting on them.
 */
export function GoalMark({ threadId }: { threadId: string }) {
  const goal = useSessions((s) => s.sessions[threadId]?.goal);
  if (!goalShown(goal)) return null;
  return (
    <span className="row-goal" data-tone={goalPillView(goal).tone} title={`Goal · ${goalBarView(goal).status}: ${goal.objective}`}>
      <Target size={12} strokeWidth={1.8} />
    </span>
  );
}
