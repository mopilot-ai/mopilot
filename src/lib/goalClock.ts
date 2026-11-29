// The window's elapsed-time estimate for an active goal between harness reports.
import type { ChatGoal } from '../../shared/model/store';

export type GoalClock = {
  threadId: string;
  createdAt: number;
  startedAt: number;
  reported: number;
  ms: number;
  at: number;
  /** wall time since the goal was set (Claude Code), not the time a harness reported */
  wall?: true;
};

export const goalElapsedMs = (clock: GoalClock, now: number) => clock.ms + Math.max(0, now - clock.at);

/**
 * Reconcile one chat's clock when the window accepts a goal snapshot, even with no mounted goal pill. Codex reports the
 * time it spent; a Claude Code goal's time is the wall time since it was set, as the CLI's own indicator counts it.
 */
export function updateGoalClock(clock: GoalClock | undefined, goal: ChatGoal | null): GoalClock | undefined {
  if (goal?.status !== 'active') return undefined;
  const { threadId, createdAt } = goal;
  if (goal.claude) {
    if (clock?.wall && clock.threadId === threadId && clock.createdAt === createdAt) return clock;
    const at = Date.now();
    // a snapshot with no set time (an old one) counts from now
    const ms = Number.isFinite(createdAt) ? Math.max(0, at - createdAt * 1000) : 0;
    return { threadId, createdAt, startedAt: at, reported: 0, ms, at, wall: true };
  }
  const reported = goal.timeUsedSeconds || 0;
  if (!clock || clock.wall || clock.threadId !== threadId || clock.createdAt !== createdAt) {
    const at = Date.now();
    return { threadId, createdAt, startedAt: at, reported, ms: reported * 1000, at };
  }
  if (clock.reported === reported) return clock;

  const at = Date.now();
  const current = goalElapsedMs(clock, at);
  // A delayed report must not rewind the clock. Forward corrections keep its subsecond phase.
  return { ...clock, reported, ms: Math.max(reported * 1000 + (current % 1000), current), at };
}
