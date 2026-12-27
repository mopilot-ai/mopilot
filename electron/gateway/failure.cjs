// Why a gateway server did not start, in words a person can act on: command not found (naming the command), could not connect, refused (it needs sign-in), ended at once (the last line of its own error output, keys hidden and cut), took too long. Never an error code, a stack or a path.
const { hideKeysInText } = require('../../shared/mcpSecrets.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');

const LINE_MAX = 100;
const NAME_MAX = 40;
/** Network failures that mean the address could not be reached. */
const UNREACHED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'CERT_HAS_EXPIRED',
]);
/** The MCP SDK's own codes: its connection closed, and its request timed out. */
const CONNECTION_CLOSED = -32000;
const REQUEST_TIMEOUT = -32001;

const cut = (/** @type {string} */ s, /** @type {number} */ n) => (s.length > n ? `${prefixUnits(s, n - 1)}…` : s);

/** The last line of a server's error output as it may be shown, or '' when it printed none. */
function lastLineOf(/** @type {string} */ output) {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
  const line = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  return line ? cut(hideKeysInText(line), LINE_MAX) : '';
}

/**
 * @param {unknown} error what the connection threw @param {{ type: string, command?: string }} launch
 * @returns {string}
 */
function failureOf(error, launch) {
  const e = /** @type {any} */ (error);
  // a refused address answers with its HTTP status; a failed fetch carries the network's code in its cause
  const code = e?.code ?? e?.cause?.code;
  if (launch.type === 'stdio') {
    const command = cut(String(launch.command ?? ''), NAME_MAX);
    if (code === 'ENOENT') return `Command not found: ${command}`;
    if (code === 'EACCES' || code === 'EPERM') return `Not allowed to run ${command}`;
  }
  if (code === 401 || code === 403) return 'Refused: it needs sign-in';
  if (code === CONNECTION_CLOSED && launch.type === 'stdio') {
    const line = typeof e?.lastLine === 'string' ? e.lastLine : '';
    return line ? `Ended at once: ${line}` : 'Ended at once';
  }
  if (code === REQUEST_TIMEOUT) return 'Took too long to answer';
  if (typeof code === 'string' && UNREACHED.has(code)) return 'Could not connect';
  if (launch.type === 'http' && /fetch failed/i.test(String(e?.message))) return 'Could not connect';
  return launch.type === 'http' ? 'It did not accept the connection' : 'It did not start';
}

module.exports = { failureOf, lastLineOf };
