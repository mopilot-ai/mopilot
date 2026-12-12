// Plan usage as the wire says it, the same on the Mac (electron/remote/usage.cjs) and on a Host (host/src/planUsage.mjs): each harness's reading as windows with their measurement time, never credentials or provider errors.
const { parseUsageText } = require('../../../shared/claudeUsageText.mjs');
const { USAGE_READ_FRESH_MS } = require('../../../shared/claudeRateLimit.mjs');
const { clock } = require('../../platform/ports/clock.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** How long a read waits for a reader (a CLI run or the network) before using what is known. */
const READ_WAIT_MS = 5_000;

/** Codex's windows, without raw provider records, credentials or error strings. */
function codexWindows(/** @type {any} */ limits) {
  return [limits?.primary, limits?.secondary].flatMap((w) => {
    if (!w) return [];
    const mins = w.windowDurationMins;
    const label = !mins
      ? 'Limit'
      : mins < 60
        ? `${mins}m`
        : mins <= 300
          ? `${Math.round(mins / 60)}h`
          : mins >= 10000
            ? 'Weekly'
            : `${Math.round(mins / 1440)}d`;
    return [{ label, usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }];
  });
}

/** Window-by-window measurement order: live data never becomes younger merely because a phone asked for it. */
function claudeReading(/** @type {any} */ r) {
  const parsed = r.state === 'success' ? parseUsageText(r.text, r.measuredAt) : null;
  const windows = new Map();
  for (const reading of /** @type {any[]} */ ([parsed, r.live])) {
    for (const w of reading?.windows ?? []) {
      const at = w.at ?? reading.at;
      if (!windows.has(w.label) || windows.get(w.label).at <= at) windows.set(w.label, { ...w, at });
    }
  }
  return [...windows.values()];
}

/** A reading's window as the wire says it. */
const wireWindow = (/** @type {any} */ w, /** @type {number} */ now) => ({
  label: w.label,
  usedPercent: w.usedPercent,
  resetsAt: w.resetsAt ?? null,
  ...(w.resetsText ? { resetsText: w.resetsText } : {}),
  at: w.at ?? 0,
  stale: !w.at || now - w.at > USAGE_READ_FRESH_MS,
});

/**
 * What `read` resolves with, or null when it takes longer than READ_WAIT_MS: it goes on by itself, so one slow reader
 * does not hold up the other accounts and the next read has its answer.
 * @template T @param {Promise<T>} read @returns {Promise<T | null>}
 */
async function inTime(read) {
  /** @type {any} */
  let timer;
  try {
    return await Promise.race([
      read,
      new Promise((/** @type {(v: null) => void} */ resolve) => {
        timer = clock.setTimeout(() => resolve(null), READ_WAIT_MS);
      }),
    ]);
  } finally {
    clock.clearTimeout(timer);
  }
}

/**
 * A basic harness's plan, from its reader (./index.cjs) on that reader's own schedule; unsupported for a harness with
 * none. A limit a turn ran into shows with its reset even where no window is read.
 * @param {any} service a BasicUsageService @param {string} id @param {any} reason @param {number} now
 */
async function basicRead(service, id, reason, now) {
  if (!service?.readable().includes(id)) return { state: 'unsupported', windows: [] };
  /** @type {any} */
  let entry = null;
  try {
    entry = await inTime(service.refresh(id, reason));
  } catch (error) {
    noteIgnored(`read the plan usage of ${id}`, error);
  }
  entry ??= service.payload().usage[id];
  const windows = (entry?.windows ?? []).map((/** @type {any} */ w) => ({ ...w, at: entry.at }));
  if (entry?.limitedUntil > now && !windows.some((/** @type {any} */ w) => w.usedPercent >= 100))
    windows.push({ label: 'Limit', usedPercent: 100, resetsAt: Math.round(entry.limitedUntil / 1000), at: now });
  return {
    state: windows.length ? 'available' : 'unavailable',
    windows: windows.map((/** @type {any} */ w) => wireWindow(w, now)),
  };
}

module.exports = { codexWindows, claudeReading, wireWindow, basicRead, inTime, READ_WAIT_MS };
