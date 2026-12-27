// The "Clean up worktrees by itself" rules (Settings → Git): what a saved value means, the choices, and the reason each rule writes down.

/** @typedef {{ merged: boolean, empty: boolean, deletedChat: boolean, unusedDays: number | null }} WorktreeRules */
/** @typedef {'deletedChat' | 'merged' | 'empty' | 'unused'} WorktreeRule */

/** The days "Not used for" offers. */
export const UNUSED_DAYS = Object.freeze([7, 14, 30, 60]);

/** All four rules off. @type {Readonly<WorktreeRules>} */
export const NO_RULES = Object.freeze({ merged: false, empty: false, deletedChat: false, unusedDays: null });

/**
 * A saved or received value as rules: anything but an exact "on" is off, so a damaged setting removes nothing.
 * @param {unknown} value
 * @returns {WorktreeRules}
 */
export function worktreeRules(value) {
  const v = /** @type {Partial<WorktreeRules>} */ (value && typeof value === 'object' ? value : {});
  return {
    merged: v.merged === true,
    empty: v.empty === true,
    deletedChat: v.deletedChat === true,
    unusedDays: UNUSED_DAYS.includes(/** @type {number} */ (v.unusedDays)) ? /** @type {number} */ (v.unusedDays) : null,
  };
}

/** @param {WorktreeRules} rules */
export const anyRule = (rules) => rules.merged || rules.empty || rules.deletedChat || rules.unusedDays !== null;

/** What both say: a rule only one of them has is off. @param {WorktreeRules} a @param {WorktreeRules} b @returns {WorktreeRules} */
export const rulesInBoth = (a, b) => ({
  merged: a.merged && b.merged,
  empty: a.empty && b.empty,
  deletedChat: a.deletedChat && b.deletedChat,
  unusedDays: a.unusedDays === b.unusedDays ? a.unusedDays : null,
});

/** @param {WorktreeRule} rule @param {number | null} days */
export const ruleReason = (rule, days) =>
  ({
    deletedChat: 'Chat deleted',
    merged: 'Branch merged',
    empty: 'No commits or changes',
    unused: `Not used for ${days} days`,
  })[rule];
