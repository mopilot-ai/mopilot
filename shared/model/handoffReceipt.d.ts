import type { HandoffMode } from './harness';

/** What a switch's handoff carried, kept with the segment it opened (electron/session/switchHandoff.cjs): the switch divider's receipt. */
export interface HandoffReceipt {
  mode: HandoffMode;
  /** turns handed over (0 for a summary or the workspace only) */
  turns: number;
  /** the number of the first of them (the ids the handoff names count from the chat's first turn: `t12` is Turn 12) */
  first: number;
  /** of them: written in full, shortened to a line, left out (named by id), and whether the newest was cut */
  full: number;
  shortened: number;
  omitted: number;
  clipped: boolean;
  /** the target model's context window the handoff was sized to, tokens */
  window: number;
  tokens: number;
  /** how the new agent can read cut turns back: with a MoPilot tool or from a file; null when it cannot */
  readBack: 'tool' | 'file' | null;
  /** the earlier pictures in the turns handed over, and how many went again with the message */
  images?: { sent: number; total: number };
}

/** The record a segment keeps of the handoff that opened it. */
export interface SegmentHandoff {
  mode: HandoffMode;
  tokens: number;
  text: string;
  /** a switch back: messages caught up */
  caught?: number;
  receipt?: HandoffReceipt;
  /** the switch lowered Full access to this row (shared/switchAccess.mjs) */
  lowered?: { from: 'full-access'; to: string };
}

/**
 * A segment's hand-over as a window holds it: the text stays in main (electron/platform/handoffTexts.cjs), and `held`
 * says that there is one and which.
 */
export type WindowHandoff = Omit<SegmentHandoff, 'text'> & { text?: string; held?: number };
