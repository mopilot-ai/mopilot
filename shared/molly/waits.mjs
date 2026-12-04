// When a bot's "tell me when" fires: a short duration from now ("10m", "2h", "1d") or an ISO instant. Kept pure so the tool, the wait store and the window read one rule.

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 };
const SHORT = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/i;
const IN_WORDS = /^in\s+(.+)$/i;

/**
 * An instant for a wait: a duration from `now` ("10m", "in 2 hours", "1d") or an ISO timestamp ("2026-12-02T09:00").
 * Throws when neither form is clear, or when the instant is not in the future.
 * @param {string} when @param {number} [now]
 */
export function parseWhen(when, now = Date.now()) {
  const text = String(when ?? '').trim();
  if (!text) throw new Error('Say when to wake you: a duration such as "10m", or a time such as "2026-12-02T09:00".');
  const short = SHORT.exec(text) ?? SHORT.exec((IN_WORDS.exec(text)?.[1] ?? '').trim());
  let at;
  if (short) {
    const unit = short[2][0].toLowerCase();
    at = now + Number(short[1]) * UNIT_MS[unit];
  } else {
    const parsed = Date.parse(text);
    if (!Number.isFinite(parsed)) throw new Error(`I can't read "${text}" as a time. Use "10m", "2h", "1d" or an ISO time.`);
    at = parsed;
  }
  if (!(at > now)) throw new Error('A wait must be in the future.');
  return Math.round(at);
}

/** A short human phrase for when a wait is due. */
export function whenText(at, now = Date.now()) {
  const ms = Number(at) - now;
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'now';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}
