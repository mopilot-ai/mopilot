// What permission a chat keeps when it moves to a harness that may lack its row: the nearest row at or below it, never a riskier one.
// Main (the switch that applies it) and the window (the switch bar that says it) both read this.

/** The permission rows from safest to riskiest. */
const LADDER = ['read-only', 'default', 'auto-review', 'full-access'];
/** The short name the switch bar uses for each row. */
export const SHORT = { 'read-only': 'Read-only', default: 'Ask', 'auto-review': 'Approve for me', 'full-access': 'Full access' };

/**
 * The target's row for a chat that is at `permission`: the highest of `rows` that is not riskier, or null when none is that safe.
 * @param {string | null | undefined} permission the chat's row ("full-access", "auto-review", "default", "read-only")
 * @param {{ id: string, permission: string }[]} rows the target's modes, each on the row it stands for
 * @returns {{ id: string, permission: string, lowered: boolean } | null}
 */
export function carryRow(permission, rows) {
  const want = LADDER.indexOf(permission ?? '');
  if (want < 0) return null;
  let best = null;
  for (const r of rows) {
    const at = LADDER.indexOf(r.permission);
    if (at >= 0 && at <= want && (!best || at > LADDER.indexOf(best.permission))) best = r;
  }
  return best && { ...best, lowered: LADDER.indexOf(best.permission) < want };
}

/**
 * The line the switch bar says when the target's row is lower than the chat's.
 * @param {string} permission the chat's row @param {string} used the row it lands on @param {string} label the target's name
 */
export const loweredNote = (permission, used, label) => `${SHORT[permission]} isn't on ${label}; using ${SHORT[used]}`;

/**
 * The line said when the chat's row is above what this machine allows.
 * @param {string} permission the chat's row @param {string} max the machine's ceiling
 */
export const cappedNote = (permission, max) => `${SHORT[permission]} is above this machine's limit; using ${SHORT[max]}`;
