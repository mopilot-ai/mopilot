// What the sheet behind the connection line says of the chosen computer: its state in a word or two, what that means for this phone's messages, and which of the two things that can help it offers.
import type { MobileSnapshot } from '../contracts';
import { macLink } from '../macLink';
import { t } from '../ui/i18n';
import { REFUSAL_TEXT } from '../../../shared/remote/relayRefusal.mjs';

export type ComputerNow = {
  pairId: string | null;
  name: string;
  /** "Connected", "Asleep", "Reconnecting…". */
  state: string;
  /** What it means here and what brings the computer back; null while there is nothing to explain. */
  body: string | null;
  /** This phone lost its own way: a try now can help. A computer that sleeps or is closed is not woken by one. */
  retry: boolean;
  /** It went to sleep: the setting on the computer that prevents it is worth naming. */
  sleeps: boolean;
};

const DAY = 24 * 60 * 60_000;

/** "2:05 PM" on the same day, "Mon 2:05 PM" within a week, the date before that. */
export function sinceWords(at: number, now: number): string {
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const when = new Date(at);
  if (when.toDateString() === new Date(now).toDateString()) return when.toLocaleTimeString([], time);
  return when.toLocaleString([], now - at < 7 * DAY ? { weekday: 'short', ...time } : { month: 'short', day: 'numeric', ...time });
}

export function computerNow(state: MobileSnapshot, now: number): ComputerNow {
  const link = macLink(state);
  const line = state.calm?.line ?? null;
  const base = { pairId: link.pairId, name: link.name, state: link.word, body: null, retry: false, sleeps: false };
  // the relay turned this phone away: its own words say why, and it asks again by itself
  if (state.refusal) return { ...base, body: REFUSAL_TEXT[state.refusal] };
  if (line && link.cutOff)
    return { ...base, state: line.text, body: t(line.kind === 'noInternet' ? 'computer.noInternet' : 'computer.lost'), retry: true };
  const seen = (link.pairId && state.presence[link.pairId]?.lastSeen) || null;
  const since = seen === null ? null : { time: sinceWords(seen, now) };
  if (link.away === 'asleep') return { ...base, body: since ? t('computer.asleepSince', since) : t('computer.asleep'), sleeps: true };
  if (link.away === 'offline') return { ...base, body: since ? t('computer.awaySince', since) : t('computer.away') };
  if (line) return { ...base, state: line.text, body: line.kind === 'macNotAnswering' ? t('computer.notAnswering') : null };
  return base;
}
