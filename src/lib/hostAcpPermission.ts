// The permission rows of an ACP agent's chat on a machine: the rows the agent's own modes map onto (its quirks' `permissionModes`), and the row such a chat is in. The menu is src/components/composer/HostAcpPermissionPicker.tsx; a new chat takes its pick in src/store/chatCreation.ts.
import { hostPermissionOf } from '../../shared/host/permissions.mjs';
import { PERMISSION_LABEL, PERMISSION_ORDER, PERMISSION_STANDARD } from '../../shared/permissionMenu.mjs';
import type { PermissionMode } from '../../shared/model/store';

export type HostAcpPermissionRow = { id: PermissionMode; native: string; label: string; detail: string };

/** The permission rows an agent's own modes give, in the menu's order: one per row some mode of the agent maps onto (`permissionModes`: mode id → row). */
export function hostAcpPermissionRows(permissionModes: Record<string, string> | undefined): HostAcpPermissionRow[] {
  const modes = permissionModes ?? {};
  return PERMISSION_ORDER.flatMap((id) => {
    const native = Object.keys(modes).find((m) => modes[m] === id);
    return native ? [{ id, native, label: PERMISSION_LABEL[id], detail: `${native} · ${PERMISSION_STANDARD[id]}` }] : [];
  });
}

/** The row a chat's pick names for this machine and agent, else the row its Host last said it is in, else Ask for approval: the mode MoPilot starts these agents in. */
export function hostAcpPermission(
  pick: unknown,
  told: unknown,
  hostId: string,
  basic: string,
  rows: readonly HostAcpPermissionRow[],
): PermissionMode {
  const has = (id: unknown): id is PermissionMode => rows.some((r) => r.id === id);
  const picked = hostPermissionOf(pick, hostId, basic);
  return has(picked) ? picked : has(told) ? told : 'default';
}
