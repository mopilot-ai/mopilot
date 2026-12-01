// Why a Host does not take the account's MoMo access (the server-signed entitlement, #5474), as every client shows it: the codes, the real cause as the Host worded it, and the one-click fix. One implementation for the Mac's main process, the renderer and the phone (shared/momoAccessView.ts types it).

export const MOMO_ACCESS_CODES = Object.freeze([
  'entitlement_missing',
  'entitlement_invalid',
  'entitlement_unknown_key',
  'entitlement_wrong_host',
  'entitlement_stale',
  'entitlement_expired',
  'entitlement_revoked',
  'clock_skew',
  'not_invited',
  'entitlement_unwritable',
]);

/** The fix a client offers for an access problem: a token that is gone, old or not for this Host is fetched again; an old app is updated; a skewed clock is checked; a withdrawn or missing invite has none. @param {string} code @returns {{ id: string, label: string } | null} */
export function momoAccessFix(code) {
  switch (code) {
    case 'entitlement_expired':
    case 'entitlement_stale':
    case 'entitlement_invalid':
    case 'entitlement_wrong_host':
      return { id: 'refresh-access', label: 'Refresh access' };
    case 'entitlement_missing':
    case 'entitlement_unknown_key':
      return { id: 'update-app', label: 'Update MoPilot' };
    case 'clock_skew':
      return { id: 'check-clock', label: 'Check the clock' };
    default:
      return null;
  }
}

/** The access problem a Host's refusal or lapse stands for (its `code` and the cause it worded), or null when it is not about access. @param {string} code @param {string} cause */
export function momoAccessProblem(code, cause) {
  return MOMO_ACCESS_CODES.includes(code) ? { code, cause, fix: momoAccessFix(code) } : null;
}

/** What a Host's `host.momoStatus` says of the access (`access: { code, message }` while the grant does not stand), as the view's problem; null for none or anything else. @param {unknown} access */
export function momoAccessOf(access) {
  const a = /** @type {any} */ (access);
  return a && typeof a.code === 'string' && typeof a.message === 'string' ? momoAccessProblem(a.code, a.message) : null;
}
