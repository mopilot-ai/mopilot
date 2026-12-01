// The permission row a pending switch to a basic harness will apply: the chat's row where the target has it, else the nearest lower one (never a riskier one).
// The composer's permission slot names it while the switch waits, and the switch bar says when it is lower.
import { useStore } from '../store/core';
import { chatBasicHarness } from '../store/chats';
import { useSessionField } from '../store/session/useSession';
import { effectivePermission, reportedPermission } from '../../shared/effectivePermission.mjs';
import { isAgentMode } from '../../shared/acpMode.mjs';
import { carryRow, loweredNote } from '../../shared/permissionCarry.mjs';
import { basicLabel } from './harness/acp';
import type { PermissionMode } from '../store/types';

export interface PendingPermission {
  /** the row the chat lands on */
  row: PermissionMode;
  /** what the switch bar says when the target's row is lower than the chat's, else null */
  note: string | null;
}

/** The row the chat's next message lands on at basic harness `target`, or null when the target maps no row that safe. */
export function usePendingPermission(threadId: string, target: string): PendingPermission | null {
  const config = useStore((s) => s.chatConfig[threadId]);
  const fallback = useStore((s) => s.prefs.permission);
  const source = useStore((s) => chatBasicHarness(threadId, s));
  const entry = useStore((s) => s.basicHarnesses.find((h) => h.id === target));
  const session = useSessionField(threadId, (s) => ({ permission: s.permission, acp: s.acp }));
  const current = source ? reportedPermission(session, true) : effectivePermission(config, fallback, { permission: session.permission });
  const rows = Object.entries(entry?.permissionModes ?? {})
    .filter(([id]) => !isAgentMode(entry?.agentModes, id))
    .map(([id, permission]) => ({ id, permission: String(permission) }));
  const best = carryRow(current, rows);
  if (!best) return null;
  return { row: best.permission as PermissionMode, note: best.lowered ? loweredNote(current!, best.permission, basicLabel(target)) : null };
}
