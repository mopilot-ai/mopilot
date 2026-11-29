// How long MoMo's server-signed entitlement lives and when a client renews it (#5474): plain numbers with no Node in them, so the phone's bundle can read them (shared/momoEntitlementClient.mjs); shared/host/momoEntitlement.mjs, which signs and verifies, exports them too.

/** A token lives 12 hours and its client renews it after 6, so a withdrawal reaches an online Host within about 6.5 hours; an offline one stops at `exp` plus its grace (12 hours when entitlements are required, 72 otherwise). */
export const ENTITLEMENT_TTL_MS = 12 * 3_600_000;
/** A client asks for a new token when the one it holds has less than this left. */
export const ENTITLEMENT_REFRESH_BELOW_MS = 6 * 3_600_000;
