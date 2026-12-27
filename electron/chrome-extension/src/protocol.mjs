// MoPilot's Chrome extension protocol (design D5, B2 step 2): the pairing code, the mutual handshake proofs and the protocol constants.
//
// The extension connects to MoPilot on loopback (ws://127.0.0.1:<port>/mopilot-chrome). Both sides know
// one secret from pairing (the code MoPilot hands the extension: `mopilot-chrome:1:<port>:<secret>`), and
// each proves it before the other trusts a single message:
//   app -> extension  { type: 'hello', protocol, nonce: A }
//   extension -> app  { type: 'auth', protocol, nonce: B, proof: HMAC(secret, `mopilot-chrome|extension|A|B`), version, capabilities }
//   app -> extension  { type: 'welcome', proof: HMAC(secret, `mopilot-chrome|app|B|A`) }
// so another process listening on the port cannot drive Chrome, and another client cannot pose as the extension.
// MoPilot opens the options page with a one-time claim code (`mopilot-claim:1:<port>:<token>`), never the
// secret, since the page's URL is visible to other local processes: the extension trades it for the pairing code
//   extension -> app  { type: 'claim', protocol, token }     app -> extension  { type: 'paired', code }
// on the socket, once. Where MoPilot installed its native messaging host (NATIVE_HOST), the page opens with
// `#pair=host` and the extension asks the host for the claim code instead, so it never appears on a command line.
// Main computes the same proofs with node:crypto (electron/capabilities/browser/chromeExtension.cjs); a unit
// test keeps the two in step.

export const PROTOCOL_NAME = 'mopilot-chrome';
export const PROTOCOL_VERSION = 1;
/** Negotiated exact tab ownership; unrelated to protocol/extension version numbers. */
export const MEMBERSHIP_CAPABILITY = 'tab-membership-v1';
/** Main can admit an exact panel tab before dispatch, instead of treating its URL as context only. */
export const PANEL_TAB_CAPABILITY = 'panel-tab-admission-v1';
/** Main writes an agent's download the extension reads from its tab into the chat's folder (downloads.mjs). */
export const DOWNLOAD_SAVE_CAPABILITY = 'agent-download-save-v1';
/** A side-panel message may hand over the tabs it mentions as well as its own (panelMentionTabs.mjs; chromePanelTab.cjs adopts each). */
export const PANEL_MENTION_CAPABILITY = 'panel-tab-mentions-v1';
/** The agent may ask the user to share one tab (share.html, shareRequests.mjs): the user's pick in the extension's own page grants it. */
export const TAB_REQUEST_CAPABILITY = 'tab-request-v1';
/** A tab picked for a message that is not sent yet: it can go back alone (session.release), and one held for a chat that has not started goes to it as it starts (session.adopt `from`). */
export const TAB_DRAFT_CAPABILITY = 'tab-drafts-v1';
/** What stands, in a chat's place, for a chat that has not started: the tabs picked for it are held under such an id. */
export const DRAFT_CHAT = /^new:\d+$/;
/** MoPilot's word that it wrote a download the extension sent in full, or couldn't: [{ id, ok }] (downloads.mjs). */
export const DOWNLOAD_SAVED = 'chrome.downloads.saved';
/** The close code of a connection another profile's extension replaced (chromeExtension.cjs #adoptPeer). */
export const REPLACED_CODE = 4409;
/** The close code of a connection whose proof MoPilot refused: it has another secret by now (chromeExtensionTransport.cjs). */
export const REFUSED_CODE = 4401;
/** MoPilot's offer in `hello`: an `auth` with `standby: true` is turned away while another extension is connected, instead of replacing it. */
export const STANDBY_CAPABILITY = 'standby-v1';
/** The close code of a standby connection turned away because another extension is connected (chromeExtensionTransport.cjs). */
export const IN_USE_CODE = 4410;

/**
 * What the extension has besides tab membership, all of it: auth reports the list, and MoPilot offers a feature only
 * when both sides have it. Membership is reported only when MoPilot offered it, as before.
 */
export const EXTENSION_CAPABILITIES = [
  PANEL_TAB_CAPABILITY,
  DOWNLOAD_SAVE_CAPABILITY,
  PANEL_MENTION_CAPABILITY,
  TAB_REQUEST_CAPABILITY,
  TAB_DRAFT_CAPABILITY,
];

/** A malformed or repeated entry enables nothing: the capability is in the list exactly once and every entry is a string. */
export const hasCapability = (value, name) =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string') && value.filter((entry) => entry === name).length === 1;
export const hasPanelTabCapability = (value) => hasCapability(value, PANEL_TAB_CAPABILITY);
export const hasDownloadSaveCapability = (value) => hasCapability(value, DOWNLOAD_SAVE_CAPABILITY);
export const hasPanelMentionCapability = (value) => hasCapability(value, PANEL_MENTION_CAPABILITY);
/** Malformed or repeated acknowledgements cannot enable exact-membership authority. */
export const hasMembershipCapability = (value) => hasCapability(value, MEMBERSHIP_CAPABILITY);
/** The native messaging host MoPilot installs (electron/capabilities/browser/chromeNativeHost.cjs HOST_NAME). */
export const NATIVE_HOST = 'ai.mopilot.code.chrome';
/** The path MoPilot serves the extension on. */
export const SOCKET_PATH = '/mopilot-chrome';
const CODE = /^mopilot-chrome:1:(\d{1,5}):([A-Za-z0-9_-]{43})$/;
const CLAIM = /^mopilot-claim:1:(\d{1,5}):([A-Za-z0-9_-]{32})$/;

/**
 * Reads a pairing code; null when it is not one.
 * @param {unknown} code
 * @returns {{ port: number, secret: string } | null}
 */
export function parsePairingCode(code) {
  const m = CODE.exec(String(code ?? '').trim());
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1024 || port > 65535) return null;
  return { port, secret: m[2] };
}

/**
 * Reads a one-time claim code; null when it is not one.
 * @param {unknown} code
 * @returns {{ port: number, token: string } | null}
 */
export function parseClaimCode(code) {
  const m = CLAIM.exec(String(code ?? '').trim());
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1024 || port > 65535) return null;
  return { port, token: m[2] };
}

/**
 * The pairing code for a port and a secret (32 bytes, base64url).
 * @param {number} port @param {string} secret
 */
export function pairingCode(port, secret) {
  return `${PROTOCOL_NAME}:${PROTOCOL_VERSION}:${port}:${secret}`;
}

/** @param {ArrayBuffer | Uint8Array} buf */
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * HMAC-SHA256 of `mopilot-chrome|role|a|b` under the secret, as hex.
 * @param {any} crypto WebCrypto (the service worker's, or Node's in tests)
 * @param {string} secret @param {'extension' | 'app'} role @param {string} a @param {string} b
 */
export async function proof(crypto, secret, role, a, b) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${PROTOCOL_NAME}|${role}|${a}|${b}`)));
}

/**
 * A random nonce (16 bytes, hex).
 * @param {any} crypto
 */
export function nonce(crypto) {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

/**
 * Compares two strings in time independent of where they differ.
 * @param {unknown} a @param {unknown} b
 */
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
