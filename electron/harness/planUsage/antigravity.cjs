// Antigravity's plan usage: `agy -p /usage --output-format json`, Antigravity's own print-mode slash command (1.1.11+),
// which answers with its quota groups and spends no model turn. Its token file or keychain attributes are checked first,
// so a signed-out host never starts it; no self-update. Read only; docs/acp-usage.md.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { prefixUnits } = require('../../../shared/textPrefix.mjs');
const { unavailable, failed, isRecord, num, text, window, windowName } = require('./common.cjs');

/** Print-mode `/usage` before this spends a model turn instead of answering with quota. */
const MIN_VERSION = [1, 1, 11];
/** A background read must never update Antigravity or open a sign-in. */
const PROBE_ENV = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
const VERSION_TIMEOUT_MS = 5_000;
const USAGE_TIMEOUT_MS = 30_000;
/** Antigravity's own deadline, so a hung read ends itself instead of being killed mid-answer. */
const PRINT_TIMEOUT = '20s';
const SESSION = 300;
const WEEKLY = 10_080;
/** The token file Antigravity keeps when it uses its file store instead of the system keychain. */
const TOKEN_FILE = ['.gemini', 'antigravity-cli', 'antigravity-oauth-token'];
/** The macOS keychain item Antigravity keeps its sign-in in; its attributes are read without a dialog. */
const KEYCHAIN = { service: 'gemini', account: 'antigravity' };
const KEYCHAIN_TIMEOUT_MS = 3_000;

/** When the binary last looked: its version is asked again only after it changes. */
let versionCache = /** @type {{ key: string, version: number[] } | null} */ (null);

/** A semantic version in `agy --version`'s output, else null. @param {string} output */
function parsedVersion(output) {
  const m = /(?:^|\s)(\d+)\.(\d+)\.(\d+)(?:\s|$)/.exec(output.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Whether version `v` is at least `min`, comparing major, minor and patch. @param {number[]} v @param {number[]} min */
function versionAtLeast(v, min) {
  for (let i = 0; i < 3; i++) {
    if (v[i] !== min[i]) return v[i] > min[i];
  }
  return true;
}

/** What identifies a binary's build: its path, modification time and size; null when it can't be looked at. @param {string} bin */
async function binaryKey(bin) {
  try {
    const info = await fs.promises.stat(bin);
    return `${bin}\0${info.mtimeMs}\0${info.size}`;
  } catch (e) {
    noteIgnored('look at the Antigravity binary before reading its usage', e, ['ENOENT', 'ENOTDIR']);
    return null;
  }
}

/**
 * The version `agy --version` reports, cached per binary build; null when it doesn't answer or names no version.
 * @param {import('./common.cjs').ReadContext} ctx @param {string | null} key
 */
async function versionOf(ctx, key) {
  if (key !== null && versionCache?.key === key) return versionCache.version;
  const res = await ctx.run([/** @type {string} */ (ctx.bin), '--version'], {
    env: { ...ctx.env, ...PROBE_ENV },
    timeoutMs: VERSION_TIMEOUT_MS,
  });
  if (res.timedOut || res.code !== 0) return null;
  const version = parsedVersion(res.output);
  if (version !== null && key !== null) versionCache = { key, version };
  return version;
}

/**
 * One bucket as a window: what it has left, its group and its own window name so equal labels from two groups stay
 * apart. @param {unknown} raw @param {string} group @param {number} now
 * @returns {import('./common.cjs').Window | null}
 */
function bucketWindow(raw, group, now) {
  if (!isRecord(raw) || raw.disabled === true) return null;
  const left = num(raw.remaining_fraction);
  if (left === null || left < 0 || left > 1) return null;
  const mins = raw.window === 'weekly' ? WEEKLY : raw.window === '5h' ? SESSION : null;
  // agy sends ISO today; a numeric reset is seconds when it sits below the millisecond epoch
  const reset = num(raw.reset_time);
  const resetAt = reset !== null && reset < 1e12 ? reset * 1000 : raw.reset_time;
  return {
    ...window(Math.round((1 - left) * 100), mins, resetAt, now),
    label: `${group} · ${windowName(mins)}`,
  };
}

/**
 * `agy -p /usage --output-format json` as a reading; null when the output isn't that answer.
 * @param {string} output @param {number} now
 * @returns {import('./common.cjs').Reading | null}
 */
function parseUsage(output, now) {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let p;
  try {
    p = JSON.parse(output.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(p) || p.status !== 'SUCCESS' || !isRecord(p.command) || p.command.name !== 'usage') return null;
  const data = isRecord(p.command.data) ? p.command.data : {};
  const groups = Array.isArray(data.groups) ? data.groups : [];
  /** @type {import('./common.cjs').Window[]} */
  const windows = [];
  for (const group of groups) {
    // sentence case: agy writes "Gemini Models" beside "Claude and GPT models"
    const name = isRecord(group) ? text(group.name)?.replace(/(?<=\s)Models\b/g, 'models') : null;
    if (!name) continue;
    for (const raw of isRecord(group) && Array.isArray(group.buckets) ? group.buckets : []) {
      const w = bucketWindow(raw, name, now);
      if (w) windows.push(w);
    }
  }
  if (!windows.length) return unavailable('Antigravity reported no plan limits for this account');
  return { state: 'success', windows, plan: null };
}

/**
 * Whether Antigravity may hold a sign-in, read without a prompt, so a host with no stored sign-in is not started.
 * `unknown`: outside macOS a keyring may hold it, so the command's own answer decides. `locked`: its keychain could
 * not be read now, so asking would prompt.
 * @param {import('./common.cjs').ReadContext} ctx @param {NodeJS.Platform} [platform]
 * @returns {Promise<'present' | 'absent' | 'unknown' | 'locked'>}
 */
async function signInPresence(ctx, platform = process.platform) {
  try {
    await fs.promises.stat(path.join(ctx.home, ...TOKEN_FILE));
    return 'present';
  } catch (e) {
    // no token file: macOS keeps agy's login in the keychain instead
    noteIgnored("look for Antigravity's saved sign-in", e, ['ENOENT', 'ENOTDIR']);
  }
  // Linux and Windows can keep it in the OS keyring too; there is no prompt-free check, so let agy say
  if (platform !== 'darwin') return 'unknown';
  const res = await ctx.run(['/usr/bin/security', 'find-generic-password', '-s', KEYCHAIN.service, '-a', KEYCHAIN.account], {
    env: ctx.env,
    timeoutMs: KEYCHAIN_TIMEOUT_MS,
  });
  if (res.timedOut) return 'locked';
  if (res.code === 0) return 'present';
  // security's 44 is errSecItemNotFound; anything else is a locked or refused keychain
  return res.code === 44 ? 'absent' : 'locked';
}

/** The longest of agy's own error text a reason quotes. */
const MAX_REASON_CHARS = 200;

/**
 * A word that is or holds a link, a host name or a path, schemed or not: agy's sign-in links carry tokens, and a host
 * such as `login.example.com` must not read as words.
 */
const LINK_WORD = /[/=]|^\W*www\.|\w\.[a-z]{2,}\b/i;

/** Text with each link-like word replaced by `[link]`. @param {string} s */
const withoutLinks = (s) =>
  s
    .split(/(\s+)/)
    .map((w) => (LINK_WORD.test(w) ? '[link]' : w))
    .join('');

/** The `error` of agy's JSON envelope (its last line that opens with `{`); null when there is none. @param {string} output */
function envelopeError(output) {
  const line = output
    .split('\n')
    .reverse()
    .find((l) => l.trimStart().startsWith('{'));
  if (!line) return null;
  try {
    // a line that opens with `{` parses only as an object
    return text(JSON.parse(line).error);
  } catch {
    return null;
  }
}

/** agy's own error in a reason: its first line, prefix dropped and capped; null when it says nothing. @param {string} said */
function firstLine(said) {
  const line = (said.split('\n').find((l) => l.trim()) ?? '').replace(/^\s*error:\s*/i, '').trim();
  if (!line) return null;
  return line.length > MAX_REASON_CHARS ? `${prefixUnits(line, MAX_REASON_CHARS - 1)}…` : line;
}

/**
 * A failed `/usage` run as a reading: signed out or an account Google asks to verify can't be fixed by asking again,
 * so they read as unavailable; anything else is a failure that names agy's own reason. Both are read with no links, so
 * neither a host name nor a token reaches the reason. @param {string} output
 * @returns {import('./common.cjs').Reading}
 */
function refusal(output) {
  const said = withoutLinks(envelopeError(output) ?? output);
  if (/\b(?:eligibility check failed|verify your account)\b/i.test(said)) {
    return unavailable('Google asks you to verify this account for Antigravity; run agy in a terminal to continue');
  }
  if (/\b(?:not (?:signed|logged) in|sign in|log in|login|authenticate)\b/i.test(said)) {
    return unavailable('Not signed in to Antigravity');
  }
  const line = firstLine(said);
  return failed(line ? `Antigravity: ${line}` : 'The Antigravity usage request failed');
}

/** @param {import('./common.cjs').ReadContext} ctx @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx) {
  if (!ctx.bin) return unavailable("Antigravity isn't installed");
  const presence = await signInPresence(ctx, ctx.platform);
  if (presence === 'absent') return unavailable('Not signed in to Antigravity');
  if (presence === 'locked') {
    // transient: the user can unlock the keychain, so back off and read again rather than hold the reason for long
    return failed('Antigravity sign-in cannot be read now; unlock the keychain and refresh');
  }
  const key = await binaryKey(ctx.bin);
  const version = await versionOf(ctx, key);
  if (version === null) return failed("Antigravity didn't answer --version");
  if (!versionAtLeast(version, MIN_VERSION)) {
    // An older version sends /usage as a paid prompt (and may spend a model turn): never ask it.
    return unavailable('This Antigravity version cannot report plan usage; update Antigravity to see its plan limits');
  }
  const res = await ctx.run([ctx.bin, '-p', '/usage', '--output-format', 'json', '--print-timeout', PRINT_TIMEOUT], {
    env: { ...ctx.env, ...PROBE_ENV },
    timeoutMs: USAGE_TIMEOUT_MS,
  });
  if (res.timedOut) return failed("Antigravity didn't answer in time");
  if (res.code !== 0) return refusal(res.output);
  return parseUsage(res.output, ctx.now()) ?? failed("Antigravity's usage answer wasn't understood");
}

/** Forget the version a binary reported (tests). */
const resetVersionCache = () => {
  versionCache = null;
};

/** Two model groups share the harness: one being full doesn't mean the other is out, so these windows never say it is. */
const drivesLimits = false;

module.exports = {
  read,
  parseUsage,
  parsedVersion,
  versionAtLeast,
  signInPresence,
  resetVersionCache,
  drivesLimits,
};
