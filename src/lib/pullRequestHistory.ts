// A chat's PR history version: what changes when its saved replies can change, without a streamed delta reading the whole history again.
/**
 * A chat's history version: a new turn, a turn that completed, or another native session (a switched harness) means other
 * saved replies. The version is the turn structure, not `updatedAt`: a running turn's streamed deltas change its update
 * time every frame, and reading a long history again on each one held the window for seconds.
 */
export const historyVersion = (updatedAt: number, nativeId: string, turns?: readonly { id: string; status: string }[] | null) => {
  if (!turns?.length) return JSON.stringify([updatedAt, nativeId]);
  const latest = turns[turns.length - 1];
  const completed = turns.findLast((turn) => turn.status === 'completed');
  return JSON.stringify([latest.id, completed?.id ?? null, nativeId]);
};
