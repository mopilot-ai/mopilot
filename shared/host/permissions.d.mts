// Machine-owned permission choices, distinct from this Mac's new-chat preferences.
import type { PermissionMode } from '../model/store';
/** fromHost: copied from the mode the Host reported (a side chat's start), not picked by the user on this Mac */
export type HostPermissionPick = { hostId: string; harness: string; value: PermissionMode; fromHost?: boolean };
export const HOST_PERMISSIONS: PermissionMode[];
export function permissionAnchorsOf(permissionModes: Record<string, string> | null | undefined): PermissionMode[];
export function nativeModeOf(permissionModes: Record<string, string> | null | undefined, anchor: string): string;
export const HOST_PLAN: 'plan';
export function isHostMode(value: unknown): value is PermissionMode | 'plan';
export function isHostPermission(value: unknown): value is PermissionMode;
export function hostPermissionOf(pick: unknown, hostId: string, harness: string): PermissionMode | null;
export function hostPermissionFamily(harness: string): 'claude' | 'codex' | null;
export type MachineChatAgentInput = {
  hostAgent?: unknown;
  ownBasic?: string | null;
  basic?: string | null;
  harness?: string | null;
  pending?: boolean;
  currentFirstTier?: string | null;
};
export function machineChatAgent(chat: MachineChatAgentInput): string | null;
export function machinePermissionFamily(chat: MachineChatAgentInput): 'claude' | 'codex' | null;
export type StartPolicy = 'inherit' | 'capped' | 'remember';
export const START_POLICY: StartPolicy;
export function startingHostMode(o: {
  pick?: unknown;
  hostId: string;
  harness: string;
  macDefault?: unknown;
  lastChosen?: unknown;
  policy?: StartPolicy;
}): PermissionMode;
