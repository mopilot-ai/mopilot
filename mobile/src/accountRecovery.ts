// Recovery preserves account state unless credentials are explicitly irrecoverable; unknown failures must not suggest deleting paired computers.
export const REFRESH_SERVICE_UPDATE = "MoPilot's sign-in service needs an update. Your computers are still saved. Try again later.";
export const REFRESH_SIGN_IN = 'This sign-in cannot be restored. Sign in again to continue; you will need to pair your computers again.';
/** The account service failed on its side (a 5xx, or an answer that is not one): the sign-in is still good, so trying again is the way. */
export const ACCOUNT_SERVER_PROBLEM = "MoPilot's server had a problem. Try again in a moment.";
/** The account service was not reached at all (no network, or it timed out). */
export const ACCOUNT_UNREACHABLE = "Can't reach MoPilot. Check your connection and try again.";

/** Only the service's explicit refusal of this sign-in (401 at refresh or with the access token) ends it; nothing else may. */
export const accountRequiresSignIn = (error: string | null) =>
  error === 'refresh interrupted; sign in again' || error === REFRESH_SIGN_IN || error === 'Account service returned HTTP 401';

const SERVER_PROBLEM =
  /^(Account service returned HTTP 5\d\d|invalid (relay )?token response|JSON Parse error\b.*|Unexpected (token|end of JSON input)\b.*)$/;
const UNREACHABLE = /^(Network request failed|Aborted|The operation was aborted\.?|Fetch request has been canceled|fetch failed\b.*)$/;

export function accountRecoveryMessage(error: string | null) {
  if (accountRequiresSignIn(error)) return REFRESH_SIGN_IN;
  if (error && SERVER_PROBLEM.test(error)) return ACCOUNT_SERVER_PROBLEM;
  if (error && UNREACHABLE.test(error)) return ACCOUNT_UNREACHABLE;
  return error;
}
