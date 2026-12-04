// The public halves of MoPilot's Host release key (Ed25519, PEM): what a published release must be signed by. The private half is the owner's alone and is held by the release CI as the secret HOST_RELEASE_SIGNING_KEY. Empty until the owner gives the public key: nothing is published or installable before that.

/**
 * A release key as it is listed: a PEM public key, or `{ pem, test: true }` for a key made for tests, which no production build ever trusts.
 * @typedef {string | { pem: string, test?: boolean }} ReleaseKey
 */

/** @type {readonly ReleaseKey[]} */
export const HOST_RELEASE_KEYS = Object.freeze([]);

/**
 * The public keys (PEM) a program trusts. A production build (a packaged app, an installed Host, a published release) trusts the baked keys that are not marked as test keys and nothing else: keys handed in are ignored. Only a source checkout under test may name its own.
 * @param {{ production: boolean, injected?: readonly ReleaseKey[], baked?: readonly ReleaseKey[] }} o
 * @returns {string[]}
 */
export function releaseKeysInUse({ production, injected, baked = HOST_RELEASE_KEYS }) {
  const listed = production || injected === undefined ? baked : injected;
  return listed.flatMap((key) => (typeof key === 'string' ? [key] : production && key.test ? [] : [key.pem]));
}
