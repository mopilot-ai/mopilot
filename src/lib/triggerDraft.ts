// The Scheduled dialog's trigger: what starts a task (a schedule, an event, or both), the trigger kinds to pick from, and the trigger as it is saved (only the fields its kind takes, none left empty).
import { TRIGGER_KINDS, triggerProblem, type Trigger } from '../../shared/trigger.mjs';

export type Starts = 'schedule' | 'event' | 'both';

/** What starts a task now: its schedule, its trigger, or both. */
export function startsOf(a: { rrule?: string; trigger?: unknown }): Starts {
  if (!a.trigger) return 'schedule';
  return a.rrule ? 'both' : 'event';
}

export const STARTS_CHOICES: [Starts, string][] = [
  ['schedule', 'On a schedule'],
  ['event', 'On an event'],
  ['both', 'On a schedule and on an event'],
];

/** The kinds to pick from, GitHub's then Linear's, each with where its events come from. */
export const TRIGGER_CHOICES = Object.entries(TRIGGER_KINDS).map(([value, k]) => ({
  value,
  label: k.label,
  hint: k.source === 'github' ? 'GitHub, as gh is signed in' : 'Linear, with your API key',
}));

/** The fields a kind takes, required first. */
export const fieldsOf = (kind: string) => {
  const k = TRIGGER_KINDS[kind];
  return k ? { need: k.need, may: k.may } : { need: [], may: [] };
};

/** The trigger as saved: its kind and only the fields that kind takes, trimmed, with empty text left out. */
export function cleanTrigger(t: Trigger): Trigger {
  const { need, may } = fieldsOf(t.kind);
  const out: Record<string, unknown> = { kind: t.kind };
  for (const k of [...need, ...may]) {
    const v = (t as unknown as Record<string, unknown>)[k];
    if (typeof v === 'string' ? v.trim() : typeof v === 'boolean') out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out as unknown as Trigger;
}

/** What keeps the trigger from being saved, in words, or null. */
export const draftProblem = (t: Trigger) => triggerProblem(cleanTrigger(t));

/**
 * What the Scheduled page says of the watch: why it can't look (in the source's own words: sign in, rate-limited), when
 * it last started a run, or that it is watching. `ago` says a time as "5 minutes ago".
 */
export function watchLine(
  s: { checkedAt?: number; firedAt?: number; error?: string | null; reason?: string | null; runError?: string | null } | null,
  ago: (ms: number) => string,
): { tone: 'error' | 'ok'; text: string } {
  if (s?.error) return { tone: 'error', text: s.reason === 'rate-limited' ? s.error : `Can’t look for events: ${s.error}` };
  if (s?.runError) return { tone: 'error', text: s.runError };
  if (s?.firedAt) return { tone: 'ok', text: `Last started a run ${ago(s.firedAt)}` };
  if (s?.checkedAt) return { tone: 'ok', text: `Watching. Last looked ${ago(s.checkedAt)}; no new events yet` };
  return { tone: 'ok', text: 'Waiting for its first look' };
}
