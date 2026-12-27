// The permission row a pending switch to a basic harness will apply: the chat's row where the target has it, else the nearest lower one (never a riskier one).
// The composer's permission slot names it while the switch waits, and the switch bar says when it is lower.
import { useStore } from '../store/core';
import { isAgentMode } from '../../shared/acpMode.mjs';
import { carryRow, loweredNote } from '../../shared/permissionCarry.mjs';
import { basicLabel } from './harness/acp';
import { useChatAccessRow } from './switchAccess';
import type { PermissionMode } from '../store/types';

export interface PendingPermission {
  /** the row the chat lands on */
  row: PermissionMode;
  /** what the switch bar says when the target's row is lower than the chat's, else null */
  note: string | null;
}

/** The row the chat's next message lands on at basic harness `target`, or null when the target maps no row that safe. */
export function usePendingPermission(threadId: string, target: string): PendingPermission | null {
  const entry = useStore((s) => s.basicHarnesses.find((h) => h.id === target));
  // where the switch itself starts from; a chat in Plan has no row to name (the switch bar says what becomes of Plan)
  const current = useChatAccessRow(threadId);
  const rows = Object.entries(entry?.permissionModes ?? {})
    .filter(([id]) => !isAgentMode(entry?.agentModes, id))
    .map(([id, permission]) => ({ id, permission: String(permission) }));
  const best = carryRow(current, rows);
  if (!best) return null;
  return { row: best.permission as PermissionMode, note: best.lowered ? loweredNote(current!, best.permission, basicLabel(target)) : null };
}
