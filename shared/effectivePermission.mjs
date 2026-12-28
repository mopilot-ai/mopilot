// Permission displays use the current native restriction before saved choices; pending destinations have no native mode yet.
import { appPermission } from './permissionMenu.mjs';
import { acpCurrentMode } from './acpMode.mjs';

export const PLAN_PERMISSION_HINT = 'Computer use can only look. Your permission choice applies after Plan mode ends.';
const TIER_PERMISSION = { readOnly: 'read-only', ask: 'default', auto: 'auto-review', full: 'full-access' };
const permissionOf = (value) => (value === 'readOnly' ? 'read-only' : typeof value === 'string' ? appPermission(value) : null);

/** The current session's reported restriction, or null before a native mode is known. */
export function reportedPermission(session, basic = false) {
  if (basic) {
    const mode = acpCurrentMode(session?.acp);
    if (mode == null) return null;
    const anchor = session.acp.anchors?.[mode];
    return typeof anchor === 'string' && Object.hasOwn(TIER_PERMISSION, anchor) ? TIER_PERMISSION[anchor] : 'default';
  }
  const value = session?.permission;
  return permissionOf(value) ?? (value == null ? null : 'default');
}

/**
 * The mode a chat stands in for what comes next (a switch, a child, a message that names no mode): the one its harness last
 * confirmed, but not a Plan switched off since, which the harness goes on reporting until the next message.
 */
export const standingMode = (session) => (session?.permission === 'plan' && session.plan === false ? null : (session?.permission ?? null));

/**
 * Whether a message leaves it to its chat how the turn runs. Only the composer names Plan on each message; the phone's, another chat's or a button's names
 * nothing, and runs in the chat's Plan while that is on. A goal and a compaction have rules of their own.
 */
export const namesNoMode = (opts) =>
  opts.plan === undefined && opts.permission === undefined && !(opts.goal || opts.goalRestart || opts.acpGoalRun || opts.compact);

/** A destination picker falls back to its saved choice while a harness switch is pending. */
export function effectivePermission(config, fallback, session = null) {
  return (
    (session?.pendingSwitch ? null : reportedPermission(session)) ?? permissionOf(config?.permission) ?? permissionOf(fallback) ?? 'default'
  );
}

/**
 * Whether a turn runs on the permission it started with. One its harness has not named yet (`pending-…`, session/controller.cjs) is still
 * starting: the pick stands until the harness says what it took.
 */
export const turnHoldsPermission = (session) =>
  session?.runningElsewhere === true ||
  ((session?.turn === 'running' || session?.turn === 'awaitingUser') && !String(session.activeTurn?.id).startsWith('pending-'));

/**
 * What a permission picker shows of a chat its harness runs in `mode` and its user set to `next`: the mode to name on its button (`shown`),
 * the one under the check mark (`selected`), and what the pick waits for when it is not `shown` yet: the running turn's end, or the next
 * message. A harness that captures a turn's sandbox reports nothing between turns, so there the pick is what comes next and shows at once,
 * unless a turn holds the earlier one (`held`, turnHoldsPermission).
 */
export function permissionPick({ keepsTurnSandbox, mode, next, held }) {
  const turnScoped = keepsTurnSandbox && mode !== 'plan' && next !== 'plan';
  const shown = turnScoped && !held ? next : mode;
  return { shown, selected: turnScoped ? next : mode, waits: shown === 'plan' || shown === next ? null : turnScoped ? 'turn' : 'message' };
}

/** The permission a chat stands on: its own, else the app's; Plan stands on the one it was entered from. */
export function standingPermission(prefs, config) {
  const own = { ...prefs, ...config };
  return own.permission === 'plan' ? own.planBasePermission : own.permission;
}
