// What in an MCP server's address, command line or error output looks like a key, and how each is shown once it is saved: an address without its query, a command with a key's value hidden (`--api-key •••`), a line of the server's error output with keys hidden. Used by main (what a row carries) and by the Add form (the one line that offers to keep a key apart).
import { quoteWord } from './mcpCommand.mjs';
import { splitLinks } from './proseLinks.mjs';

/** What stands where a key was. */
export const MASK = '•••';

/** A name that holds a key: a query parameter, a flag, an env variable. */
const KEY_NAME = /key|token|secret|passw|pwd|auth|credential|signature|(^|[-_])sig($|[-_])/i;
/** A value that is a key whatever it is called: a vendor's prefix, or a long run of token characters. */
const KEY_VALUE = /^(?:(?:sk|pk|rk|ghp|gho|ghs|ghu|glpat|xox[abprs]|AKIA|AIza)[-_A-Za-z0-9]{12,}|[A-Za-z0-9_-]{32,})$/;

/** Whether a name or a value looks like a key. */
export const looksLikeKeyName = (/** @type {string} */ name) => KEY_NAME.test(name);
export const looksLikeKeyValue = (/** @type {string} */ value) => KEY_VALUE.test(value);

/** @param {string} url @returns {URL | null} */
function parsed(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** An address as it may be shown again: no user name or password, no query, no fragment. */
export function addressOf(/** @type {string} */ url) {
  const u = parsed(url);
  if (!u) return url.split(/[?#]/)[0];
  u.username = '';
  u.password = '';
  u.search = '';
  u.hash = '';
  return u.href;
}

/** The first query parameter of an address that holds a key, or null. @returns {{ param: string, value: string } | null} */
export function keyInAddress(/** @type {string} */ url) {
  const u = parsed(url);
  if (!u) return null;
  for (const [param, value] of u.searchParams) if (value && (looksLikeKeyName(param) || looksLikeKeyValue(value))) return { param, value };
  return null;
}

/** An address without one query parameter. */
export function withoutParam(/** @type {string} */ url, /** @type {string} */ param) {
  const u = parsed(url);
  if (!u) return url;
  u.searchParams.delete(param);
  return u.href;
}

/** One word of a command line, with a key in it hidden: an address's query goes, `NAME=value` of a key name keeps its name. */
function hideInWord(/** @type {string} */ word) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word)) return keyInAddress(word) || /[?#]/.test(word) ? addressOf(word) : word;
  const pair = /^(-{0,2}[\w.-]+)=(.*)$/s.exec(word);
  if (pair && pair[2] && (looksLikeKeyName(pair[1]) || looksLikeKeyValue(pair[2]))) return `${pair[1]}=${MASK}`;
  return looksLikeKeyValue(word) ? MASK : word;
}

/** The arguments of a command with each key's value hidden: the value after a key's flag, `--flag=value`, `NAME=value`, an address's query, a bare key. */
export function hideKeysInArgs(/** @type {string[]} */ args) {
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    out.push(hideInWord(a));
    // `--api-key VALUE`: the flag names a key, the next word is it
    if (/^-{1,2}[\w.-]+$/.test(a) && looksLikeKeyName(a) && i + 1 < args.length && !args[i + 1].startsWith('-')) {
      out.push(MASK);
      i += 1;
    }
  }
  return out;
}

/** A stdio server's command line as a row shows it: the whole command, a key's value hidden. */
export function maskedLine(/** @type {{ command: string, args: string[] }} */ launch) {
  return [launch.command, ...hideKeysInArgs(launch.args)].map((w) => (w === MASK ? w : quoteWord(w))).join(' ');
}

/** A line with each address in it as it may be shown again (addressOf); a scheme written in capitals is read as one too. */
const hideInLinks = (/** @type {string} */ line) =>
  splitLinks(line.replace(/\bhttps?:\/\//gi, (scheme) => scheme.toLowerCase()))
    .map((part, i) => (i % 2 ? addressOf(part) : part))
    .join('');

/** A line of a server's own words with keys hidden: `name=value` and `name: value` of a key's name, a bearer token, a vendor's key, an address's query. */
export function hideKeysInText(/** @type {string} */ line) {
  const named = line
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, `$1 ${MASK}`)
    .replace(/([\w.-]*(?:key|token|secret|passw\w*|pwd|auth\w*|credential)[\w.-]*["']?\s*[=:]\s*)["']?[^\s"',;&]+["']?/gi, `$1${MASK}`);
  return hideInLinks(named).replace(/(?:(?:sk|pk|rk|ghp|gho|ghs|ghu|glpat|xox[abprs]|AKIA|AIza)[-_A-Za-z0-9]{12,})/g, MASK);
}
