// Full access answers Claude Code's own asks (a safety check it raises even in bypassPermissions) without a card; questions and the user's ask rules still reach them.
const { restoreMode } = require('./sessionOptions.cjs');

/** Tools whose ask is a question for the user or a plan to accept, never an approval Full access stands in for. */
const NEEDS_USER = new Set(['AskUserQuestion', 'ExitPlanMode']);

/**
 * The allow MoPilot answers an ask with by itself, or null when the ask needs a card. Both sides must say Full access: the mode the CLI
 * last confirmed (it raised the ask under it) and the chat's latest choice (notePermission: a move away from Full access counts before
 * the CLI takes it, read-only included). An ask a user's `permissions.ask` rule forced is theirs to answer, as the SDK says.
 * @param {{ nativeMode?: string, permission?: string }} s the live session
 * @param {string} toolName
 * @param {Record<string, unknown> | undefined} input
 * @param {{ matchedAskRule?: unknown, signal?: AbortSignal } | undefined} options
 * @returns {Promise<{ behavior: 'allow', updatedInput: Record<string, unknown> }> | null}
 */
function fullAccessAllow(s, toolName, input, options) {
  if (s.nativeMode !== 'bypassPermissions' || s.permission !== 'full-access') return null;
  if (NEEDS_USER.has(toolName) || options?.matchedAskRule || options?.signal?.aborted) return null;
  return Promise.resolve({ behavior: 'allow', updatedInput: input ?? {} });
}

/**
 * Judges an ask on the mode its CLI reported before it. The SDK hands an ask over as it reads it, while an `init` or `status` from the
 * same read still waits for the session's loop: on a busy Mac, Full access then showed a card it answers itself. One turn of the event
 * loop lets that loop take in what was read first; only an ask Full access may answer waits, while its CLI has not confirmed it.
 * @template T
 * @param {{ nativeMode?: string, permission?: string }} s @param {string} toolName @param {() => T | Promise<T>} ask
 * @returns {T | Promise<T>}
 */
function afterReports(s, toolName, ask) {
  if (s.permission !== 'full-access' || s.nativeMode === 'bypassPermissions' || NEEDS_USER.has(toolName)) return ask();
  return new Promise((resolve) => setImmediate(resolve)).then(ask);
}

/**
 * The chat's permission choice now, which its CLI may take only later (a move into or out of read-only, or out of plan). Sent with
 * each turn and by every permission change (permissions.cjs noteDesiredPermission); anything but a choice is ignored.
 * @param {{ permission?: string, nativeMode?: string, restoreMode?: string }} s @param {unknown} permission @returns {true}
 */
function notePermission(s, permission) {
  if (typeof permission === 'string') {
    const inPlan = s.nativeMode === 'plan' || s.permission === 'plan';
    s.permission = permission;
    // while in plan mode or moving to read-only, reconcilePermission does not call setPermissionMode on the CLI,
    // so ExitPlanMode's restore target must track the chat's newly chosen permission here
    if (permission !== 'plan' && (inPlan || permission === 'read-only')) s.restoreMode = restoreMode(permission);
  }
  return true;
}

module.exports = { fullAccessAllow, afterReports, notePermission };
