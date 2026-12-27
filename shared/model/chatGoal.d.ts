// A chat's goal as the goal bar shows it, whichever harness runs it.
import type { ThreadGoal } from '../../src/protocol/v2/ThreadGoal';

/**
 * A chat's goal in the goal bar: Codex's ThreadGoal as the app-server reports it, or the snapshot
 * Sage keeps for a Claude Code goal (src/lib/claudeGoals.ts), which adds its round count and can
 * end "stopped" (the loop ended without the condition being met).
 */
export type ChatGoalStatus = ThreadGoal['status'] | 'stopped';

export type ChatGoal = Omit<ThreadGoal, 'status'> & {
  status: ChatGoalStatus;
  claude?: { iterations: number; lastReason: string | null; limit: number | null };
  /** Codex: paused by MoPilot as it quit (main sets it, electron/harness/codex.cjs) */
  pausedAtQuit?: boolean;
  /**
   * Why a stopped goal ended short, when the harness said: the check judged it impossible, or an error ended it
   * (Claude Code, shared/claudeGoals.mjs). `detail` is the harness's own words.
   */
  stopReason?: GoalStopReason;
};

export type GoalStopReason = { kind: 'impossible' | 'error'; detail: string | null };
