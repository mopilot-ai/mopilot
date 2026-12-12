// Consent reconciliation and the first-run sharing choice stay available in the public app independently of optional reporting.
const { shareUsageDataEnabled } = require('../../shared/usageData.mjs');
/**
 * Consent reconciliation is account behavior even without an observer: this Mac must say on, and an account that has
 * not answered (null) does not hold it back; an account that said off does.
 */
function mergeConsent(local, account) {
  const acct = typeof account === 'boolean' ? account : null;
  const loc = typeof local === 'boolean' ? local : null;
  const value = shareUsageDataEnabled(loc) && acct !== false;
  return { value, put: value !== acct, write: value !== loc };
}

/**
 * The sharing choice the saved state starts with when it holds none: an install with nothing saved starts off, one that
 * already ran keeps what it had, which was on. Returns null when the user has already chosen.
 * @param {Record<string, any> | undefined} state ui-state.json as read
 * @param {{ installId?: boolean, threads?: boolean }} [seen] the install's other traces: its id file, saved chats
 * @returns {boolean | null}
 */
function initialShareChoice(state, seen = {}) {
  if (typeof state?.prefs?.shareUsageData === 'boolean') return null;
  return Object.keys(state ?? {}).some((k) => k !== 'stateVersion') || !!seen.installId || !!seen.threads;
}

module.exports = { mergeConsent, initialShareChoice };
