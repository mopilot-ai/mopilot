// The link's public vocabulary: the events it takes, the effects it asks for, the snapshot it shows and every number its timers use.

/** `unknown`: the system has not said yet (the first moments after a start). */
export type NetType = 'wifi' | 'cellular' | 'other' | 'none' | 'unknown';
export type LinkState = 'idle' | 'down' | 'up';
export type DownCause = 'offline' | 'refused' | 'busy' | 'closed' | 'dialFailed' | 'checkFailed';
export type Halt = 'unauthorized' | 'notJoined' | 'pairRemoved' | 'disabled';
export interface LinkHello {
  acks: boolean;
  tokenExpiresAt: number | null;
  info: unknown;
}
export interface LinkSnapshot {
  state: LinkState;
  cause: DownCause | null;
  upSince: number | null;
  downSince: number | null;
  epoch: number;
  checking: boolean;
}
export interface LinkModel {
  readonly opaque: true;
}
export type LinkEvent =
  // `urgent`: it must go out while the app is in the background too (an approval answered from a notification); any other want waits for the app
  | { type: 'want'; reason: string; on: boolean; urgent?: boolean }
  | { type: 'foreground'; awayMs: number }
  | { type: 'background' }
  | { type: 'network'; net: NetType }
  | { type: 'progress'; event?: boolean }
  // the relay is about to write a message of this size: nothing else can arrive before the whole of it has
  | { type: 'incoming'; bytes: number }
  // `queuedBytes`: the size of the oldest frame the relay has not acknowledged, which is what must leave before anything can answer
  | { type: 'waiting'; on: boolean; queuedBytes: number }
  // a frame the relay acknowledged: its size, and the time from when its bytes could start to leave until the answer
  | { type: 'acked'; bytes: number; ms: number }
  | { type: 'opened'; epoch: number; hello: LinkHello }
  // `halt`: the dial learned the pair or the account is gone; the link stops and says so
  | { type: 'dialFailed'; epoch: number; refusalCode?: 4503 | 4429 | 4423 | 4403; closeCode?: number; halt?: Halt }
  | { type: 'closed'; epoch: number; code?: number }
  | { type: 'pong'; epoch: number }
  | { type: 'tokenRenewed'; expiresAt: number }
  // `unauthorized`: the account service said 401, which waiting does not fix
  | { type: 'tokenFailed'; unauthorized?: boolean }
  | { type: 'wake' };
export type LinkEffect =
  | { type: 'dial'; epoch: number; deadlineMs: number }
  | { type: 'cancelDial'; epoch: number }
  | { type: 'ping'; epoch: number; answerMs: number }
  | { type: 'close'; epoch: number; code: number; reason: string }
  | { type: 'renewToken' }
  | { type: 'wake'; at: number }
  | { type: 'halt'; reason: Halt };

export const BACKOFF_BASE_MS = 500;
export const BACKOFF_CAP_MS = 5000;
/** An outage that has outlasted this many dials (about half a minute) is not a blip: the wait between two may grow to this. The person coming back and a network that changed dial at once either way. */
export const LONG_OUTAGE_DIALS = 12;
export const LONG_OUTAGE_CAP_MS = 10_000;
/** A relay restart closes every phone at once: the first redial spreads over this long. */
export const RESTART_SPREAD_MS = 1500;
/** The relay's connect bucket refills once a second, so a dial restarts at most this often. */
export const FLAP_GUARD_MS = 1000;
/** A link must stay up this long before its failures are forgotten. */
export const STABLE_UP_MS = 10_000;
export const AWAY_MS = 10_000;
export const LATE_WAKE_MS = 5000;
export const PING_UNKNOWN_MS = 1500;
export const PING_MIN_MS = 1000;
export const PING_MAX_MS = 4000;
/** Each question in a row that got no answer gives the next one twice the time, up to this many times and for this long: a link that keeps failing its checks and keeps coming back is slow, not dead. */
export const PATIENCE_STEPS = 4;
export const PATIENCE_FOR_MS = 60_000;
/** The longest a large message is waited for, whatever its size and the speed say. */
export const INCOMING_MAX_MS = 60_000;
export const SILENCE_MIN_MS = 1500;
export const SILENCE_MAX_MS = 20_000;
export const DIAL_MIN_MS = 6000;
export const DIAL_MAX_MS = 20_000;
/** A dial is token (3 round trips) plus relay (4): its own time seeds the round trip. */
export const DIAL_ROUND_TRIPS = 7;
export const IDLE_PING_MS = 10_000;
export const IDLE_PING_SLOW_MS = 30_000;
export const IDLE_BUSY_WINDOW_MS = 60_000;
export const PARK_MS = 5000;
export const HOLD_MS = 25_000;
/** In the background, this long after the last answer nothing more is on its way (the next part of a file leaves as soon as the last one is answered). */
export const REST_MS = 1000;
export const RENEW_EARLY_MS = 60_000;
export const RENEW_MAX_WAIT_MS = 10 * 60_000;
export const RENEW_ANSWER_MS = 15_000;
/** The relay keeps a socket this long past its token's expiry. */
export const TOKEN_GRACE_MS = 60_000;
// the relay's own waits, as shared/remote/relayRefusal.mjs words them (a test holds the two together)
export const REFUSAL_BASE_MS = 15_000;
export const REFUSAL_CAP_MS = 5 * 60_000;
export const REFUSAL_CODES = new Set([4503, 4429, 4423, 4403]);
/** The system's "no network" is wrong at times (a stale report after the app slept), so the link still tries this often; without a network a try fails at once and costs nothing. */
export const NO_NET_TRY_MS = 5000;
/** A renewed token is not renewed again sooner than this, whatever its expiry says: a clock that is off must not renew every second. */
export const RENEW_GAP_MS = 30_000;
/** Bytes per second before anything was measured: a poor cellular link, either way. */
export const GOODPUT_UNKNOWN = 32_000;
/** The most that is believed of a measured speed: a link that was fast a minute ago turns slow without changing its name (an elevator, too far from the access point). */
export const GOODPUT_TRUSTED = 64_000;
/** A smaller frame's time is latency, not throughput. */
export const GOODPUT_SAMPLE_BYTES = 8000;

/** The time queued bytes need to leave the phone; an answer cannot come before that, and a link is not dead because a photo is on its way. */
export const drainMs = (queuedBytes: number, goodput: number | null): number =>
  Math.min(SILENCE_MAX_MS, Math.round((queuedBytes / (goodput ?? GOODPUT_UNKNOWN)) * 1000));

/** How long something that waits may hear nothing before the link is questioned: four round trips, plus the time its queued bytes need. */
export const silenceBudgetMs = (rttMs: number | null, queuedBytes: number, goodput: number | null): number =>
  Math.min(SILENCE_MAX_MS, Math.max(SILENCE_MIN_MS, rttMs === null ? 0 : Math.round(4 * rttMs)) + drainMs(queuedBytes, goodput));
