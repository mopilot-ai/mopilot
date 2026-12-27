// The one place that decides which connection words a person sees and when: delays before a line is drawn, a minimum time it stays, and a pause of health before it goes.
import type { LinkSnapshot, NetType } from './linkReducer';

export interface CalmPair {
  presence: 'online' | 'sleeping' | 'gone' | 'unknown';
  goneSince: number | null;
  /** When the phone's own socket closed around that time, before or just after it. */
  ownSocketClosedAt: number | null;
}
export type CalmKind = 'reconnecting' | 'noInternet' | 'stillTrying' | 'asleep' | 'macOffline' | 'macNotAnswering' | 'updating';
export interface CalmInput {
  link: LinkSnapshot;
  net: NetType;
  pair: CalmPair | null;
  machineName: string;
  followPendingSince: number | null;
  macSilentSince: number | null;
}
/**
 * `spoken` and `spokenAt` keep what was announced, so a repeat inside 30 s stays quiet and "Connected again" follows only a spoken
 * outage; `spokenOutage` says what the last announcement was about, so an outage is not kept quiet by an "Updating…" just before it.
 */
export interface CalmMemory {
  shown: CalmKind | null;
  shownAt: number | null;
  healthySince: number | null;
  spoken: boolean;
  spokenOutage: boolean;
  spokenAt: number | null;
  /** The chip that is drawn, and since when. */
  chip: CalmStatus['chip'];
  chipAt: number | null;
}
export interface CalmStatus {
  line: { kind: CalmKind; text: string } | null;
  chip: { kind: 'asleep' | 'macOffline'; text: string } | null;
  accessibilityValue: 'Connected' | 'Reconnecting' | 'Computer asleep' | 'Computer offline';
  announce: string | null;
}

export const RECONNECT_DELAY_MS = 3000;
/** A Wi-Fi to cellular handoff can report no network for under a second, so even a known cause waits this long. */
export const OFFLINE_DELAY_MS = 1000;
export const STILL_TRYING_DELAY_MS = 20_000;
export const MAC_GONE_DELAY_MS = 3000;
/** Our own socket closing around the moment the Mac is reported gone is a relay event, not the Mac leaving: a relay that restarts drops both, in either order. */
export const RELAY_EVENT_WINDOW_MS = 12_000;
export const UPDATING_DELAY_MS = 3000;
export const MIN_VISIBLE_MS = 1500;
export const HEALTHY_CLEAR_MS = 1000;
export const REPEAT_QUIET_MS = 30_000;

type LineKind = Exclude<CalmKind, 'asleep' | 'macOffline'>;
const TEXT: Record<LineKind, string> = {
  reconnecting: 'Reconnecting…',
  noInternet: 'No internet connection',
  stillTrying: 'Still trying to reach MoPilot…',
  macNotAnswering: "Your computer isn't answering",
  updating: 'Updating…',
};
const OUTAGE: readonly CalmKind[] = ['reconnecting', 'noInternet', 'stillTrying'];
export const isOutage = (kind: CalmKind) => OUTAGE.includes(kind);
/** The phone itself lost its way to every computer, long enough to be told: what the relay last said of them is history. */
export const cutOff = ({ calm }: { calm?: Pick<CalmStatus, 'line'> }) => !!calm?.line && isOutage(calm.line.kind);

export const initialCalmMemory: CalmMemory = {
  shown: null,
  shownAt: null,
  healthySince: null,
  spoken: false,
  spokenOutage: false,
  spokenAt: null,
  chip: null,
  chipAt: null,
};

/** What stays when the screens turn to another computer while the phone itself is cut off: it is the same outage, so it is neither drawn nor said anew. */
export function sameOutage({ shown, shownAt, healthySince, spoken, spokenOutage, spokenAt }: CalmMemory): CalmMemory {
  return {
    ...initialCalmMemory,
    ...(shown !== null && isOutage(shown) ? { shown, shownAt, healthySince, spoken } : {}),
    ...(spokenOutage ? { spokenOutage, spokenAt } : {}),
  };
}

/** When the line for a link that is down is drawn and which words it uses; null while the outage is shorter than its delay. */
function outageKind(input: CalmInput, now: number): { kind: LineKind | null; at: number[] } {
  const { link } = input;
  if (link.state !== 'down' || link.downSince === null) return { kind: null, at: [] };
  const since = link.downSince;
  const elapsed = now - since;
  if (input.net === 'none' || link.cause === 'offline')
    return { kind: elapsed >= OFFLINE_DELAY_MS ? 'noInternet' : null, at: [since + OFFLINE_DELAY_MS, since + STILL_TRYING_DELAY_MS] };
  const at = [since + RECONNECT_DELAY_MS, since + STILL_TRYING_DELAY_MS];
  if (elapsed >= STILL_TRYING_DELAY_MS) return { kind: 'stillTrying', at };
  return { kind: elapsed >= RECONNECT_DELAY_MS ? 'reconnecting' : null, at };
}

/** What the computer last said about itself. While the link is briefly down that stays as it was: a chip must not blink in an outage nobody is told about. */
function chipOf(input: CalmInput, clock: number, told: boolean): { chip: CalmStatus['chip']; at: number[] } {
  const { pair, link, machineName } = input;
  if (!pair || link.state === 'idle' || told) return { chip: null, at: [] };
  const now = link.state === 'down' && link.downSince !== null ? Math.min(clock, link.downSince) : clock;
  if (pair.presence === 'sleeping') return { chip: { kind: 'asleep', text: 'Asleep' }, at: [] };
  if (pair.presence !== 'gone' || pair.goneSince === null) return { chip: null, at: [] };
  const own = pair.ownSocketClosedAt;
  // a close later than the usual delay came after the chip was drawn, and must not take it away again
  const relayEvent = own !== null && own - pair.goneSince < MAC_GONE_DELAY_MS && pair.goneSince - own <= RELAY_EVENT_WINDOW_MS;
  const due = pair.goneSince + (relayEvent ? RELAY_EVENT_WINDOW_MS : MAC_GONE_DELAY_MS);
  return { chip: now >= due ? { kind: 'macOffline', text: `${machineName} · Offline` } : null, at: [due] };
}

/** A chip once drawn stays as long as a line does; an outage that is told, a link that is off or no computer (`over`) takes it at once. Answers when it goes, while it only waits for that. */
function holdChip(memory: CalmMemory, found: CalmStatus['chip'], over: boolean, now: number): number | null {
  if (found) {
    if (memory.chip?.kind !== found.kind) memory.chipAt = now;
    memory.chip = found;
    return null;
  }
  const until = memory.chipAt === null ? null : memory.chipAt + MIN_VISIBLE_MS;
  if (!over && until !== null && now < until) return until;
  memory.chip = memory.chipAt = null;
  return null;
}

/**
 * What to draw now. Feed the returned memory back in with the next call; `nextEvaluationAt` is when the answer can change by itself,
 * so a caller sets one timer instead of polling. A status stays at least 1.5 s once drawn and goes only after 1 s without cause.
 */
export function calmStatus(
  input: CalmInput,
  memory: CalmMemory,
  now: number,
): { status: CalmStatus; memory: CalmMemory; nextEvaluationAt: number | null } {
  const down = outageKind(input, now);
  const chip = chipOf(input, now, down.kind !== null);
  const up = input.link.state === 'up';
  const updatingAt = !up || input.followPendingSince === null ? null : input.followPendingSince + UPDATING_DELAY_MS;
  let want: LineKind | null = down.kind;
  if (want === null && up && input.macSilentSince !== null) want = 'macNotAnswering';
  if (want === null && updatingAt !== null && now >= updatingAt) want = 'updating';

  const next = { ...memory };
  const chipUntil = holdChip(next, chip.chip, !input.pair || input.link.state === 'idle' || down.kind !== null, now);
  let announce: string | null = null;
  if (want !== null) {
    // spoken when a line appears, and when a smaller matter turns into an outage; the words of one outage may change in silence
    const outage = isOutage(want);
    const appears = next.shown === null || (outage && !isOutage(next.shown));
    const repeat = next.spokenAt !== null && now - next.spokenAt < REPEAT_QUIET_MS && (next.spokenOutage || !outage);
    // one kept quiet as a repeat is said after all when it lasts
    const lasts = outage && !next.spoken && now - (input.link.downSince as number) >= STILL_TRYING_DELAY_MS;
    if ((appears && !repeat) || lasts) {
      announce = TEXT[want];
      next.spoken = outage;
      next.spokenOutage = outage;
      next.spokenAt = now;
    }
    if (next.shown !== want) next.shownAt = now;
    next.shown = want;
    next.healthySince = null;
  } else if (next.shown !== null) {
    // health is a link that is up or off; one that is down and still inside its delay has not come back
    next.healthySince = input.link.state === 'down' ? null : (next.healthySince ?? now);
    if (next.healthySince !== null && now >= next.healthySince + HEALTHY_CLEAR_MS && now >= (next.shownAt as number) + MIN_VISIBLE_MS) {
      if (next.spoken) announce = 'Connected again';
      Object.assign(next, { shown: null, shownAt: null, healthySince: null, spoken: false });
    }
  }

  const drawn = next.shown;
  const line = drawn !== null && Object.hasOwn(TEXT, drawn) ? { kind: drawn, text: TEXT[drawn as LineKind] } : null;
  let accessibilityValue: CalmStatus['accessibilityValue'] = 'Connected';
  if (next.chip?.kind === 'asleep') accessibilityValue = 'Computer asleep';
  else if (next.chip?.kind === 'macOffline') accessibilityValue = 'Computer offline';
  else if (drawn !== null && isOutage(drawn)) accessibilityValue = 'Reconnecting';

  const times = [...down.at, ...chip.at, chipUntil, updatingAt];
  if (next.shown !== null && want === null && next.healthySince !== null)
    times.push(Math.max((next.healthySince as number) + HEALTHY_CLEAR_MS, (next.shownAt as number) + MIN_VISIBLE_MS));
  const later = times.filter((t): t is number => t !== null && t > now);
  return {
    status: { line, chip: next.chip, accessibilityValue, announce },
    memory: next,
    nextEvaluationAt: later.length ? Math.min(...later) : null,
  };
}
