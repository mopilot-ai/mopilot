// Types for the native permission projection shared by main and renderer surfaces.
export type EffectivePermission = 'plan' | 'read-only' | 'default' | 'auto-review' | 'full-access';
export interface PermissionSession {
  plan?: boolean;
  permission?: string | null;
  pendingSwitch?: unknown;
  acp?: { modes?: unknown; configOptions?: unknown; anchors?: Record<string, string> | null } | null;
}
export const PLAN_PERMISSION_HINT: string;
export function reportedPermission(session?: PermissionSession | null, basic?: boolean): EffectivePermission | null;
export function effectivePermission(
  config?: { permission?: string | null } | null,
  fallback?: string | null,
  session?: PermissionSession | null,
): EffectivePermission;

/** Whether a turn runs on the permission it started with: one its harness has not named yet is still starting. */
export function turnHoldsPermission(
  session?: { turn?: string; activeTurn?: { id?: string } | null; runningElsewhere?: boolean } | null,
): boolean;
/** What a permission picker shows of a chat that runs in `mode` and is set to `next`, and what a pick not shown yet waits for. */
export function permissionPick(o: { keepsTurnSandbox: boolean; mode: EffectivePermission; next: EffectivePermission; held: boolean }): {
  shown: EffectivePermission;
  selected: EffectivePermission;
  waits: 'turn' | 'message' | null;
};

/** The mode a chat stands in for what comes next: the one last confirmed, but not a Plan switched off since. */
export function standingMode(session?: PermissionSession | null): string | null;
/** Whether a message leaves it to its chat how the turn runs: it names neither Plan nor a permission, and is no goal or compaction. */
export function namesNoMode(opts: {
  plan?: boolean;
  permission?: string | null;
  goal?: unknown;
  goalRestart?: unknown;
  acpGoalRun?: unknown;
  compact?: unknown;
}): boolean;
export function standingPermission(
  prefs: { permission?: string | null; planBasePermission?: string | null },
  config?: { permission?: string | null; planBasePermission?: string | null } | null,
): string | null | undefined;
