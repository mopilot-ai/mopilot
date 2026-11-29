// Validates Host registry facts before the app stores or uses them.
const { isJsonRecord } = require('../../shared/jsonRecord.mjs');

const MAX_SOCKET_PATH = 200;
const MAX_CAPABILITIES = 16;

/**
 * Whether `v` is a path the app may hand to `ssh -L local:<path>`: absolute, bounded, and free of the characters ssh reads as structure (`:` starts a host and port, brackets an IPv6 address) or a terminal reads as control.
 * A macOS Host's path holds a space (`Application Support`), so that stays allowed. A Windows Host listens on a named pipe, which
 * Win32-OpenSSH does not forward, and gives a port on its own loopback instead (`127.0.0.1:<port>`, host/src/windowsCli.mjs `tunnelEnd`):
 * `ssh -L local:127.0.0.1:<port>` reaches it the same way.
 * @param {unknown} v
 * @returns {v is string}
 */
const validSocketPath = (v) =>
  typeof v === 'string' &&
  v.length <= MAX_SOCKET_PATH &&
  (/^\/[^:[\]\\\u0000-\u001f\u007f]+$/.test(v) || (/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(v) && Number(v.slice(10)) < 65536));

/**
 * Whether `v` is a Host's name as it gives it in a challenge (host/src/pairing.mjs): 32 hex digits.
 * @param {unknown} v
 * @returns {v is string}
 */
const validHostKey = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

/**
 * The capability flags a Host reported: only plain lowercase names with a boolean, at most 16 of them; anything else is dropped.
 * @param {unknown} v
 * @returns {Record<string, boolean>}
 */
function booleanFlags(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k, x]) => /^[a-z]{1,16}$/.test(k) && typeof x === 'boolean')
      .slice(0, MAX_CAPABILITIES),
  );
}

/** A saved wait can keep its original deadline once the Host confirms the staged build again. @param {unknown} value */
function savedPendingUpdate(value) {
  if (
    !isJsonRecord(value) ||
    typeof value.build !== 'string' ||
    typeof value.since !== 'number' ||
    !Number.isSafeInteger(value.since) ||
    value.since < 0
  )
    return null;
  return { build: value.build, since: value.since, awaitingStatus: /** @type {const} */ (true) };
}

module.exports = { validSocketPath, validHostKey, booleanFlags, savedPendingUpdate };
