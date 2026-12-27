// The readings of each login's plan windows the app keeps for a chart: at most one per login and window every 30 minutes, for 60 days, on this computer only. Pure: a store goes in, a new one comes out.
import { identityKey } from './identityKey.mjs';

/** The least time between two kept readings of one window. */
export const HISTORY_EVERY_MS = 30 * 60_000;
/** How long a reading is kept. */
export const HISTORY_KEEP_MS = 60 * 24 * 60 * 60_000;
/** Readings, and the time they span, a chart needs before it draws: fewer say nothing yet. */
export const HISTORY_MIN_READINGS = 4;
export const HISTORY_MIN_SPAN_MS = 2 * 60 * 60_000;

/** @typedef {[at: number, used: number]} Reading */
/** @typedef {Record<string, Reading[]>} History readings by seriesKey, oldest first */

/** The key of one login's one window. @param {string} harness @param {string} account @param {string} window */
export const seriesKey = (harness, account, window) => identityKey(harness, account, window);

/** @param {unknown} v @returns {v is Reading} */
const isReading = (v) => Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);

/**
 * A stored value read back: only well-formed readings of series keys, kept in time order. Anything else is dropped.
 * @param {unknown} value
 * @returns {History}
 */
export function readHistory(value) {
  /** @type {History} */
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    const readings = list.filter(isReading).sort((a, b) => a[0] - b[0]);
    if (readings.length) out[key] = readings;
  }
  return out;
}

/**
 * The history with one reading added, when it is due: its window has none within 30 minutes of it, and its figure is a
 * percent. What is older than 60 days goes. The same object when nothing changes.
 * @param {History} history
 * @param {{ harness: string, account: string, window: string, used: number, at: number }} r
 * @param {number} [now]
 * @returns {History}
 */
export function recordReading(history, r, now = r.at) {
  if (!Number.isFinite(r.at) || !Number.isFinite(r.used) || r.used < 0 || r.used > 100 || r.at > now + 60_000) return history;
  const key = seriesKey(r.harness, r.account, r.window);
  const list = history[key] ?? [];
  const last = list[list.length - 1];
  if (last && r.at - last[0] < HISTORY_EVERY_MS) return history;
  const kept = list.filter(([at]) => now - at <= HISTORY_KEEP_MS);
  return { ...history, [key]: [...kept, [r.at, Math.round(r.used)]] };
}

/**
 * The history with every plan window of one login's reading added (each as recordReading says). A window past its reset since
 * the reading says nothing of what is used now and is not kept.
 * @param {History} history
 * @param {string} harness
 * @param {string} account
 * @param {{ label: string, usedPercent: number, resetsAt?: number | null }[]} windows `resetsAt` in unix seconds
 * @param {number} at when the figures were measured
 * @param {number} [now]
 * @returns {History}
 */
export function recordWindows(history, harness, account, windows, at, now = at) {
  let next = history;
  for (const w of windows) {
    if (w.resetsAt && w.resetsAt * 1000 <= at) continue;
    next = recordReading(next, { harness, account, window: w.label, used: w.usedPercent, at: Math.min(at, now) }, now);
  }
  return next;
}

/**
 * The history without the logins of `harness` that are not in `known`, or without one login: a removed login keeps no readings.
 * @param {History} history
 * @param {string} harness
 * @param {(account: string) => boolean} keep
 * @returns {History}
 */
export function keepAccounts(history, harness, keep) {
  /** @type {History} */
  const out = {};
  let changed = false;
  for (const [key, list] of Object.entries(history)) {
    const [h, account] = /** @type {[string, string]} */ (JSON.parse(key));
    if (h === harness && !keep(account)) changed = true;
    else out[key] = list;
  }
  return changed ? out : history;
}

/**
 * The history with one login's readings given to another login of the same harness, merged in time order with any that
 * one has. The same object when there are none.
 * @param {History} history
 * @param {string} harness
 * @param {string} from
 * @param {string} to
 * @returns {History}
 */
export function moveAccount(history, harness, from, to) {
  let out = history;
  for (const [key, list] of Object.entries(history)) {
    const [h, account, window] = /** @type {[string, string, string]} */ (JSON.parse(key));
    if (h !== harness || account !== from) continue;
    if (out === history) out = { ...history };
    const next = seriesKey(harness, to, window);
    out[next] = [...list, ...(out[next] ?? [])].sort((a, b) => a[0] - b[0]);
    delete out[key];
  }
  return out;
}

/**
 * One window's readings in the last `days` days, as the peak share used on each local day, oldest day first; null for a day with
 * no reading.
 * @param {Reading[]} readings
 * @param {number} days
 * @param {number} now
 * @returns {{ day: string, peak: number | null }[]}
 */
export function dailyPeaks(readings, days, now) {
  const stem = (/** @type {Date} */ d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const peaks = new Map();
  for (const [at, used] of readings) peaks.set(stem(new Date(at)), Math.max(peaks.get(stem(new Date(at))) ?? 0, used));
  const today = new Date(now);
  return Array.from({ length: days }, (_, i) => {
    const day = stem(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i)));
    return { day, peak: peaks.get(day) ?? null };
  });
}

/**
 * Whether a login's windows hold enough to draw: some window with enough readings over enough time.
 * @param {Reading[][]} windows
 */
export const hasEnough = (windows) =>
  windows.some((w) => w.length >= HISTORY_MIN_READINGS && w[w.length - 1][0] - w[0][0] >= HISTORY_MIN_SPAN_MS);
