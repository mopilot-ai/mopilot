// opencode's local usage: the totals its own `opencode stats` command reports for this computer, terminal sessions
// included. MoPilot opens none of opencode's database, auth file or keys.
const { unavailable, failed, isRecord, num } = require('../planUsage/common.cjs');

/** How far back the totals go. */
const DAYS = 30;
const VERSION_TIMEOUT_MS = 15_000;
const STATS_TIMEOUT_MS = 30_000;
/** More models and tools make a longer answer than a plan's. */
const MAX_OUTPUT = 1_000_000;
/** The probe neither updates the CLI nor asks anything. */
const PROBE_ENV = { OPENCODE_DISABLE_AUTOUPDATE: 'true' };

/** The major version `opencode --version` names ("opencode v2.4.3"), else null. @param {string} output */
function majorVersion(output) {
  const m = /(?:^|\s)v?(\d+)\.\d+\.\d+/.exec(output);
  return m ? Number(m[1]) : null;
}

/** A count: a finite number of zero or more, else null. @param {unknown} v */
function count(v) {
  const n = typeof v === 'number' ? num(v) : null;
  return n !== null && n >= 0 ? n : null;
}

/**
 * `opencode stats --json` as a reading: every token it counted (cached ones included) and the cost it reports, null
 * when it reports none; null when the output isn't that answer.
 * @param {string} output
 * @returns {import('./index.cjs').LocalReading | null}
 */
function parseStats(output) {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let p;
  try {
    p = JSON.parse(output.slice(start, end + 1));
  } catch {
    return null;
  }
  const t = isRecord(p) && isRecord(p.tokens) ? p.tokens : null;
  const cache = t && isRecord(t.cache) ? t.cache : null;
  if (!isRecord(p) || !t || !cache) return null;
  const parts = [t.input, t.output, t.reasoning, cache.read, cache.write].map(count);
  if (parts.includes(null)) return null;
  const cost = count(p.cost);
  return {
    state: 'success',
    days: DAYS,
    tokens: /** @type {number[]} */ (parts).reduce((a, b) => a + b, 0),
    // free and subscription models report nothing to pay: no figure rather than "$0.00"
    costUsd: cost !== null && cost >= 0.005 ? cost : null,
  };
}

/** @param {import('../planUsage/common.cjs').ReadContext} ctx @returns {Promise<import('./index.cjs').LocalReading>} */
async function read(ctx) {
  if (!ctx.bin) return unavailable("opencode isn't installed");
  const env = { ...ctx.env, ...PROBE_ENV };
  const asked = await ctx.run([ctx.bin, '--version'], { env, timeoutMs: VERSION_TIMEOUT_MS });
  const major = asked.timedOut || asked.code !== 0 ? null : majorVersion(asked.output);
  if (major === null) return failed("opencode didn't answer --version");
  // 1.x has other statistics flags: never guess at them
  if (major !== 2) return unavailable('This opencode version reports no local usage');
  // --standalone: a private server for this one answer, not the background service chats may be using
  const res = await ctx.run([ctx.bin, 'stats', '--days', String(DAYS), '--json', '--standalone'], {
    env,
    timeoutMs: STATS_TIMEOUT_MS,
    maxOutput: MAX_OUTPUT,
  });
  if (res.timedOut) return failed("opencode didn't answer in time");
  if (res.code !== 0) return failed('The opencode statistics request failed');
  return parseStats(res.output) ?? failed("opencode's statistics weren't understood");
}

module.exports = { read, parseStats, majorVersion };
