// The turns main started on its own and told no one of (a compaction of a long idle chat, electron/session/idleCompaction.cjs): the window marks no unread, moves no chat up the sidebar and counts no turn for them.
import { sessionOf } from './session/useSession';

/** The ids of the silent turns that began and have not ended. */
const running = new Set<string>();

/** A turn began: whether main says it is silent (its session's active turn carries that). */
export function silentTurnBegan(threadId: string, turnId: string): boolean {
  if (sessionOf(threadId).activeTurn?.silent) running.add(turnId);
  return running.has(turnId);
}

/** A turn ended: whether it was a silent one; it is forgotten either way. */
export function silentTurnEnded(threadId: string, turnId: string): boolean {
  const was = running.delete(turnId);
  const active = sessionOf(threadId).activeTurn;
  return was || (active?.id === turnId && active.silent === true);
}
