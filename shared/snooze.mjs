// Snooze and usage-limit rules for chats: the times a chat can be snoozed until, what a stored snooze or limit means, and how long is left; read by main (electron/session/chatSnooze.cjs, chatLimit.cjs), the sidebar and a paired phone.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Why a snoozed chat came back before its time. */
export const WAKE_REASONS = Object.freeze(['time', 'approval', 'question', 'failed']);

/** The furthest a chat can be snoozed. */
export const MAX_SNOOZE_MS = 366 * DAY;

/** An evening preset is offered only while it is at least this far away. */
const EVENING_MIN_MS = 30 * MINUTE;

const at = (now, days, hour) => {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};

/**
 * The times the snooze menu offers, soonest first. `resetsAt` is when the chat's usage limit lifts: "Until usage
 * resets" is there only while that is still ahead.
 * @param {number} now @param {number | null} [resetsAt]
 * @returns {{ id: 'hour' | 'evening' | 'tomorrow' | 'reset', label: string, until: number }[]}
 */
export function snoozeChoices(now, resetsAt = null) {
  const out = [{ id: 'hour', label: '1 hour', until: now + HOUR }];
  const evening = at(now, 0, 18);
  if (evening - now >= EVENING_MIN_MS) out.push({ id: 'evening', label: 'This evening', until: evening });
  out.push({ id: 'tomorrow', label: 'Tomorrow morning', until: at(now, 1, 9) });
  if (Number.isFinite(resetsAt) && /** @type {number} */ (resetsAt) > now && /** @type {number} */ (resetsAt) - now <= MAX_SNOOZE_MS)
    out.push({ id: 'reset', label: 'Until usage resets', until: /** @type {number} */ (resetsAt) });
  return out.sort((a, b) => a.until - b.until);
}

/** Whether `until` is a time a chat can be snoozed until: ahead of now, and within a year. @param {unknown} until @param {number} now */
export function validUntil(until, now) {
  return typeof until === 'number' && Number.isFinite(until) && until > now && until - now <= MAX_SNOOZE_MS;
}

/**
 * A chat's stored snooze, as one of three things: snoozed until a time (`until`), back before its time or at it and not
 * opened yet (`back` says why), or nothing. Anything else stored is nothing.
 * @param {unknown} raw
 * @returns {{ until: number | null, at: number, back: string | null } | null}
 */
export function snoozeOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  const when = typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0;
  if (typeof r.until === 'number' && Number.isFinite(r.until) && r.until > 0) return { until: r.until, at: when, back: null };
  if (typeof r.back === 'string' && WAKE_REASONS.includes(r.back)) return { until: null, at: when, back: r.back };
  return null;
}

/** Whether the stored snooze keeps the chat out of the lists. @param {unknown} raw */
export const isSnoozed = (raw) => snoozeOf(raw)?.until != null;

/** Whether the chat came back and has not been opened since. @param {unknown} raw */
export const isBack = (raw) => snoozeOf(raw)?.back != null;

/** A chat's stored usage limit: when it was hit and when it lifts (null: not known). @param {unknown} raw @returns {{ at: number, resetsAt: number | null } | null} */
export function limitOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  const resetsAt = typeof r.resetsAt === 'number' && Number.isFinite(r.resetsAt) && r.resetsAt > 0 ? r.resetsAt : null;
  return { at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0, resetsAt };
}

/** The time left until `at`, as short words ("45 min", "3 h", "2 d"); "" once it has passed. @param {number} at @param {number} now */
export function timeLeft(at, now) {
  const ms = at - now;
  if (!(ms > 0)) return '';
  if (ms < HOUR) return `${Math.max(1, Math.ceil(ms / MINUTE))} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} d`;
}

/**
 * What a limited chat's row says: "Limited" and, when its reset is known and still ahead, how long is left. Null when the
 * chat is not limited or the limit has lifted (the row then shows how its turn ended).
 * @param {unknown} raw @param {number} now
 */
export function limitedWords(raw, now) {
  const limit = limitOf(raw);
  if (!limit) return null;
  // no reset known: the limit is told for a day, then the row goes back to how its turn ended
  if (limit.resetsAt === null) return now - limit.at < DAY ? { label: 'Limited', left: '' } : null;
  const left = timeLeft(limit.resetsAt, now);
  return left ? { label: 'Limited', left } : null;
}
