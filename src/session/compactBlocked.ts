// Why a chat can't compact right now, from its harness's own block and its compact capability: shared by the context panel's button and the command palette's row.
/** Running turns queue compaction; capability and ownership refusals still block it. */
export function compactBlocked(blocked: string | null, state: string | null): string | null {
  if (blocked) return blocked;
  if (state === 'absent') return "This agent can't compact chats.";
  return state === 'disabled' ? "Compacting isn't available in this chat right now." : null;
}
