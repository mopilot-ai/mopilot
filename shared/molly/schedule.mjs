// A bot's repeating schedule ("every 2h", "daily 09:00", "weekdays 09:00", "weekly mon 09:00") and when it next falls, in the computer's own time zone. Pure, so the tool, the store and the window read one rule.

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** The shortest repeat a bot may set: a tighter loop is a poll, which the rules forbid. */
export const MIN_EVERY_MS = 15 * 60_000;
const EVERY = /^(?:every\s+)?(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)$/i;
const CLOCK = /^(\d{1,2}):(\d{2})$/;

const clockOf = (text) => {
  const m = CLOCK.exec(String(text ?? '').trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
};

/**
 * A schedule from its words, or throws with what to write instead.
 * @param {string} text
 * @returns {{ kind: 'every', ms: number } | { kind: 'daily' | 'weekdays', hour: number, minute: number } | { kind: 'weekly', day: number, hour: number, minute: number }}
 */
export function parseSchedule(text) {
  const words = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!words) throw new Error('Say how often: "every 2h", "daily 09:00", "weekdays 09:00" or "weekly mon 09:00".');
  if (words === 'hourly' || words === 'every hour') return { kind: 'every', ms: 3_600_000 };
  const every = EVERY.exec(words);
  if (every) {
    const ms = Number(every[1]) * (every[2].startsWith('h') ? 3_600_000 : 60_000);
    if (ms < MIN_EVERY_MS) throw new Error('A repeat must be at least 15 minutes apart.');
    return { kind: 'every', ms };
  }
  const [head, a, b] = words.split(' ');
  const at = clockOf(b === undefined ? a : b);
  if ((head === 'daily' || head === 'weekdays') && at && b === undefined) return { kind: head, hour: at.hour, minute: at.minute };
  if (head === 'weekly' && DAYS.includes(String(a).slice(0, 3)) && at)
    return { kind: 'weekly', day: DAYS.indexOf(a.slice(0, 3)), hour: at.hour, minute: at.minute };
  throw new Error(`I can't read "${words}" as a schedule. Use "every 2h", "daily 09:00", "weekdays 09:00" or "weekly mon 09:00".`);
}

/** The schedule in words again, as the window shows it. */
export function scheduleText(spec) {
  if (spec.kind === 'every') return spec.ms % 3_600_000 === 0 ? `every ${spec.ms / 3_600_000}h` : `every ${spec.ms / 60_000}m`;
  const clock = `${String(spec.hour).padStart(2, '0')}:${String(spec.minute).padStart(2, '0')}`;
  if (spec.kind === 'weekly') return `weekly ${DAYS[spec.day]} ${clock}`;
  return `${spec.kind} ${clock}`;
}

/** The first instant after `after` (local time) the schedule falls on. */
export function nextAt(spec, after) {
  if (spec.kind === 'every') return after + spec.ms;
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setHours(spec.hour, spec.minute);
  // every kind falls within the next eight days, so this loop always returns
  for (;;) {
    const day = d.getDay();
    const fits =
      spec.kind === 'daily' || (spec.kind === 'weekdays' && day !== 0 && day !== 6) || (spec.kind === 'weekly' && day === spec.day);
    if (fits && d.getTime() > after) return d.getTime();
    d.setDate(d.getDate() + 1);
    d.setHours(spec.hour, spec.minute);
  }
}
