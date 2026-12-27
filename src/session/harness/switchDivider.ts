// The divider a chat's saved segment leaves where it changed agents, and what it says when the switch lowered Full access (the words and the way back).
import { native } from '../../lib/native';
import type { Segment } from '../../harness/types';
import type { StatusNoteItem } from '../../store/types';
import { loweredFullSay } from '../../../shared/switchAccess.mjs';

/** The texts main holds of these segments' hand-overs, by their numbers (electron/platform/handoffTexts.cjs). */
export async function handoverTexts(segs: readonly Segment[]): Promise<Record<number, string>> {
  const held = segs.flatMap((g) => (g.handoff?.held === undefined ? [] : [g.handoff.held]));
  return held.length ? native.chats.handoffTexts(held) : {};
}

/**
 * The divider note of segment `index`: `text` is its ordinary words; a switch that lowered Full access adds the words after it, keeps the ordinary ones in `head` and carries what was lowered, for the divider's second line and its action.
 * @param handoff the segment's saved handoff record
 */
export function switchDividerNote(
  index: number,
  text: string,
  handoff: { text: string; receipt?: StatusNoteItem['receipt']; lowered?: { from: 'full-access'; to: string } },
): StatusNoteItem {
  const lowered = handoff.lowered;
  const say = lowered ? loweredFullSay(lowered.from, lowered.to) : null;
  return {
    type: 'statusNote',
    id: `switch-${index}`,
    kind: 'switch',
    text: say ? `${text} · ${say}` : text,
    ...(say ? { head: text } : {}),
    handoff: handoff.text,
    ...(handoff.receipt ? { receipt: handoff.receipt } : {}),
    ...(say && lowered ? { lowered } : {}),
  };
}
