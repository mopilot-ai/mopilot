// Permission anchors and mode choices scoped to one machine and harness, and the agent a chat on a machine runs there now (its Host's settled pick, its own ACP id, or a held switch's current agent).
import { agentOfKind, hostFamilyOfHarness, isHostFamily } from './chatIds.mjs';
/** A permission anchor as the composer, the Host policy and this module name it. @typedef {'read-only' | 'default' | 'auto-review' | 'full-access'} PermissionMode */
/** @param {string} harness @returns {'claude' | 'codex' | null} */
export const hostPermissionFamily = (harness) =>
  hostFamilyOfHarness(harness) ?? (isHostFamily(harness) ? /** @type {'claude' | 'codex'} */ (harness) : null);
/**
 * The agent a chat on a machine runs on now ('claude', 'codex', or a basic agent's bare id), or null when unknown.
 * The Host's reported agent (`hostAgent`, after a switch settled or a continue) and the chat's own ACP id (`ownBasic`,
 * ignoring any held switch) win over composer props (`basic`, `harness`), because a switched chat keeps its original id
 * and a held switch's model, permission and plan picks still apply to the current agent until the switch settles.
 * @param {{ hostAgent?: unknown, ownBasic?: string | null, basic?: string | null, harness?: string | null, pending?: boolean, currentFirstTier?: string | null }} chat
 * @returns {string | null}
 */
export function machineChatAgent({ hostAgent, ownBasic, basic, harness, pending, currentFirstTier }) {
  const moved = agentOfKind(hostAgent);
  if (moved) return hostFamilyOfHarness(moved) ?? moved;
  if (ownBasic) return hostFamilyOfHarness(ownBasic) ?? ownBasic;
  if (pending) return currentFirstTier || null;
  if (basic) return hostFamilyOfHarness(basic) ?? basic;
  return harness || null;
}
/**
 * The first-tier permission family ('claude' | 'codex') of a chat on a machine, or null when the machine runs an agent without Host permission anchors.
 * @param {{ hostAgent?: unknown, ownBasic?: string | null, basic?: string | null, harness?: string | null, pending?: boolean, currentFirstTier?: string | null }} chat
 * @returns {'claude' | 'codex' | null}
 */
export const machinePermissionFamily = (chat) => hostPermissionFamily(machineChatAgent(chat) ?? '');
export const HOST_PERMISSIONS = ['default', 'read-only', 'auto-review', 'full-access'];

/**
 * The anchors an agent's own modes map onto (`permissionModes`: its mode id -> anchor), in the canonical order; empty when it names none.
 * @param {Record<string, string> | null | undefined} permissionModes
 * @returns {PermissionMode[]}
 */
export function permissionAnchorsOf(permissionModes) {
  const mapped = new Set(Object.values(permissionModes ?? {}));
  return /** @type {PermissionMode[]} */ (HOST_PERMISSIONS.filter((p) => mapped.has(p)));
}

/**
 * The agent's own mode id for a permission anchor, when its quirks map one; the anchor itself otherwise (an agent whose mode ids are the anchors).
 * @param {Record<string, string> | null | undefined} permissionModes
 * @param {string} anchor
 */
export function nativeModeOf(permissionModes, anchor) {
  return Object.keys(permissionModes ?? {}).find((id) => permissionModes[id] === anchor) ?? anchor;
}
/** The mode a chat is in while its agent only plans: not a pick of the permission menu, but what a message with Plan on asks a Host that takes it (`planMode` on the agent's row) to hold. */
export const HOST_PLAN = 'plan';
/** Whether a message may carry this mode to a Host: a permission anchor, or Plan. @param {unknown} value */
export const isHostMode = (value) => value === HOST_PLAN || (typeof value === 'string' && HOST_PERMISSIONS.includes(value));
/** @param {unknown} value @returns {value is PermissionMode} */
export const isHostPermission = (value) => typeof value === 'string' && HOST_PERMISSIONS.includes(value);
/** @param {unknown} pick @param {string} hostId @param {string} harness */
export function hostPermissionOf(pick, hostId, harness) {
  const p = /** @type {any} */ (pick);
  return p?.hostId === hostId && p.harness === harness && isHostPermission(p.value) ? p.value : null;
}
/**
 * How a machine chat with no pick of its own starts, until the owner decides (#5403): `inherit` takes this Mac's default as it is, `capped` takes it but never Full access (Approve for me at most), `remember` takes the last mode chosen on that machine for that agent.
 * @typedef {'inherit' | 'capped' | 'remember'} StartPolicy
 */
/** @type {StartPolicy} */
export const START_POLICY = 'inherit';
/**
 * The mode a chat on a machine starts in for one agent: the pick kept for that machine and agent, else what the policy says from this Mac's default or the last mode chosen there, else the plain "Ask for approval". One function for every start path, so no path has a default of its own.
 * @param {{ pick?: unknown, hostId: string, harness: string, macDefault?: unknown, lastChosen?: unknown, policy?: StartPolicy }} o `macDefault`: this Mac's `prefs.permission`; `lastChosen`: the last mode picked on this machine for this agent
 * @returns {PermissionMode}
 */
export function startingHostMode({ pick, hostId, harness, macDefault, lastChosen, policy = START_POLICY }) {
  const picked = hostPermissionOf(pick, hostId, harness);
  if (picked) return picked;
  if (policy === 'remember') return isHostPermission(lastChosen) ? lastChosen : 'default';
  if (!isHostPermission(macDefault)) return 'default';
  return policy === 'capped' && macDefault === 'full-access' ? 'auto-review' : macDefault;
}
