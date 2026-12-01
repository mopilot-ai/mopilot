// Muse's plan usage: `muse usage --json`, the subscription allowance Muse documents for other programs (1.4.13+), run
// with no self-update and no sign-in. An older Muse takes an unknown subcommand as a prompt, so `usage` runs only once
// `muse --help` lists it.
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { unavailable, failed, isRecord, num, text, window } = require('./common.cjs');

/** A background read must never update Muse or start a sign-in. */
const PROBE_ENV = { MUSE_NO_AUTO_UPDATE: '1', MUSE_LOGIN: '0', MUSE_LAUNCHER_INSTALL: '0' };
const HELP_TIMEOUT_MS = 2_000;
const USAGE_TIMEOUT_MS = 6_000;
const SESSION = 300;
const WEEKLY = 10_080;

/** Whether `muse --help` lists a `usage` command, keyed by the binary's path, size and modification time. */
let helpCache = /** @type {{ key: string, lists: boolean } | null} */ (null);

const stripAnsi = (/** @type {string} */ s) => s.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

/** Whether Muse's help lists `usage` among its commands. @param {string} help */
function helpListsUsage(help) {
  const commands = stripAnsi(help)
    .split(/^Commands:\s*$/m)[1]
    ?.split(/^\S/m)[0];
  return commands !== undefined && /^\s+usage(?:\s{2,}|\s*$)/m.test(commands);
}

/** One allowance window: null when absent, undefined when malformed. @param {unknown} v @param {number} mins @param {number} now */
function allowanceWindow(v, mins, now) {
  if (v == null) return null;
  const used = isRecord(v) ? num(v.usedPercent) : null;
  if (!isRecord(v) || used === null || used < 0) return undefined;
  return window(used, mins, v.resetsAtMs ?? null, now);
}

/** Why Muse reported no allowance (its reason codes). @param {unknown} reason */
const noAllowance = (reason) =>
  unavailable(
    reason === 'api_key'
      ? 'Muse is signed in with an API key, which has no plan limits'
      : reason === 'no_allowance'
        ? 'This Muse account has no subscription allowance'
        : 'Muse reported no subscription allowance',
  );

/**
 * `muse usage --json` (schemaVersion 1) as a reading; null when the output isn't that. Output may carry other lines
 * around the JSON object.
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
  if (!isRecord(p) || p.schemaVersion !== 1 || !('allowance' in p)) return null;
  if (p.allowance === null) return noAllowance(p.reason);
  if (!isRecord(p.allowance)) return null;
  const session = allowanceWindow(p.allowance.window, SESSION, now);
  const weekly = allowanceWindow(p.allowance.weekly, WEEKLY, now);
  if (session === undefined || weekly === undefined) return null;
  const windows = [session, weekly].filter((w) => w !== null);
  return windows.length ? { state: 'success', windows, plan: text(p.allowance.tier) } : noAllowance(p.reason);
}

/** What identifies a binary's build: its path, modification time and size; null when it can't be looked at (help is then asked each time). @param {string} bin */
async function binaryKey(bin) {
  try {
    const info = await fs.promises.stat(bin);
    return `${bin}\0${info.mtimeMs}\0${info.size}`;
  } catch (e) {
    noteIgnored('look at the Muse binary before reading its usage', e, ['ENOENT', 'ENOTDIR']);
    return null;
  }
}

/** @param {import('./common.cjs').ReadContext} ctx @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx) {
  if (!ctx.bin) return unavailable("Muse isn't installed");
  const env = { ...ctx.env, ...PROBE_ENV };
  const key = await binaryKey(ctx.bin);
  let lists = key !== null && helpCache?.key === key ? helpCache.lists : null;
  if (lists === null) {
    const help = await ctx.run([ctx.bin, '--help'], { env, timeoutMs: HELP_TIMEOUT_MS });
    if (help.code !== 0 || help.timedOut) return failed("Muse didn't answer --help");
    lists = helpListsUsage(help.output);
    if (key !== null) helpCache = { key, lists };
  }
  if (!lists) return unavailable('This Muse version has no usage command; update Muse to see its plan limits');
  const res = await ctx.run([ctx.bin, 'usage', '--json'], { env, timeoutMs: USAGE_TIMEOUT_MS });
  if (res.timedOut) return failed("Muse didn't answer in time");
  if (res.code !== 0)
    return /\bnot (?:logged|signed) in\b/i.test(res.output)
      ? unavailable('Not signed in to Muse')
      : failed('The Muse usage request failed');
  return parseUsage(res.output, ctx.now()) ?? failed("Muse's usage answer wasn't understood");
}

/** Forget what Muse's help said (tests). */
const resetHelpCache = () => {
  helpCache = null;
};

module.exports = { read, parseUsage, helpListsUsage, resetHelpCache };
