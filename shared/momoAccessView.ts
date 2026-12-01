// What the client shows when a Host does not take the account's MoMo access (the server-signed entitlement, #5474): codes, cause and the one-click fix (the rules are shared/momoAccess.mjs).
import type { MomoFix, Open } from './momoView.ts';
import { MOMO_ACCESS_CODES as CODES, momoAccessFix as fixOf, momoAccessProblem as problemOf } from './momoAccess.mjs';

export const MOMO_ACCESS_CODES = CODES as readonly (
  | 'entitlement_missing'
  | 'entitlement_invalid'
  | 'entitlement_unknown_key'
  | 'entitlement_wrong_host'
  | 'entitlement_stale'
  | 'entitlement_expired'
  | 'entitlement_revoked'
  | 'clock_skew'
  | 'not_invited'
  | 'entitlement_unwritable'
)[];

/** Why this Host does not take the account's MoMo access (the server-signed entitlement, #5474), with the real cause shown as is and the one-click fix when one exists. */
export interface MomoAccessProblem {
  code: Open<(typeof MOMO_ACCESS_CODES)[number]>;
  cause: string;
  fix: MomoFix | null;
}

/** The access problem a Host's refusal of the grant stands for (its `code` and the cause it worded), or null when the refusal is not about access. */
export const momoAccessProblem = (code: string, cause: string): MomoAccessProblem | null => problemOf(code, cause);

/** The fix a client offers for an access problem. */
export const momoAccessFix = (code: string): MomoFix | null => fixOf(code);
