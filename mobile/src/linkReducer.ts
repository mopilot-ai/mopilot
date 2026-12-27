// The phone's relay link as one pure state machine: an event and the clock in, a new model and the effects the shell must run out; deadlines, never timers.
import {
  AWAY_MS,
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  DIAL_MAX_MS,
  DIAL_MIN_MS,
  DIAL_ROUND_TRIPS,
  FLAP_GUARD_MS,
  HOLD_MS,
  IDLE_BUSY_WINDOW_MS,
  IDLE_PING_MS,
  IDLE_PING_SLOW_MS,
  GOODPUT_SAMPLE_BYTES,
  GOODPUT_TRUSTED,
  GOODPUT_UNKNOWN,
  LATE_WAKE_MS,
  NO_NET_TRY_MS,
  INCOMING_MAX_MS,
  PARK_MS,
  PATIENCE_FOR_MS,
  PATIENCE_STEPS,
  PING_MAX_MS,
  PING_MIN_MS,
  PING_UNKNOWN_MS,
  RENEW_ANSWER_MS,
  RENEW_EARLY_MS,
  RENEW_GAP_MS,
  RENEW_MAX_WAIT_MS,
  REST_MS,
  RESTART_SPREAD_MS,
  SILENCE_MIN_MS,
  STABLE_UP_MS,
  TOKEN_GRACE_MS,
  drainMs,
  silenceBudgetMs,
  REFUSAL_CODES,
  type DownCause,
  type Halt,
  type LinkEffect,
  type LinkEvent,
  type NetType,
} from './linkTypes';
export * from './linkTypes';
import type { LinkModel } from './linkTypes';
import type { Model } from './linkModel';
import { dialAfter, forget, holding, rand, redial, refusalWait } from './linkWaits';
export { initialLinkModel, snapshotOf } from './linkModel';

const CLOSE_CHECK = 4000;
const CLOSE_NET = 4001;
const CLOSE_AWAY = 4002;
const CLOSE_TOKEN = 4003;
const CLOSE_NORMAL = 1000;
const CLOSE_DISABLED = 4423;

const wanted = (m: Model) => m.wants.length > 0 && m.halted === null && !m.parked;
/** The time the rest of a large message needs to arrive. */
const arriving = (m: Model, now: number) => (m.incoming ? Math.max(0, m.incoming.by - now) : 0);
const patience = (m: Model, now: number) => (now < m.patientUntil ? 2 ** Math.min(m.missed, PATIENCE_STEPS) : 1);
const answerMs = (m: Model, now: number) => {
  const base = m.rtt === null ? PING_UNKNOWN_MS : Math.min(PING_MAX_MS, Math.max(PING_MIN_MS, 4 * m.rtt));
  // a question waits behind the bytes already on their way, and its answer behind those on theirs
  return patience(m, now) * (base + (m.waiting ? drainMs(m.queued, m.goodput) : 0)) + arriving(m, now);
};
const budget = (m: Model) => silenceBudgetMs(m.rtt, m.queued, m.goodput);
const blend = (was: number | null, value: number) => (was === null ? value : 0.75 * was + 0.25 * value);
/** The speed the next wait counts on: a slower moment counts at once, a faster one little by little. */
const speed = (was: number | null, bytes: number, ms: number) => {
  const value = Math.min(GOODPUT_TRUSTED, (bytes / ms) * 1000);
  return was !== null && value < was ? value : blend(was, value);
};
/** Nothing arrived for as long as a socket is trusted unasked: frames that came in while the app was away or busy prove it alive. */
const silent = (m: Model, now: number) => now - m.lastInbound >= AWAY_MS;

function down(m: Model, now: number, cause: DownCause) {
  m.state = 'down';
  if (!holding(m, now)) m.cause = m.net === 'none' ? 'offline' : cause;
  m.downSince ??= now;
}

/** The link is wanted and has no socket: it is down and dials now, whatever the system says about the network, because a person or a changed network asked. */
function begin(m: Model, now: number, since: number | null) {
  m.state = 'down';
  if (!holding(m, now)) m.cause = m.net === 'none' ? 'offline' : null;
  m.downSince = since ?? now;
  dialAfter(m, now);
}

function cancelDial(m: Model, fx: LinkEffect[]) {
  if (m.dial) fx.push({ type: 'cancelDial', epoch: m.dial.epoch });
  m.dial = null;
}

/** The live socket is gone (closed by the relay or by us); a link that stayed up less than the stable time adds to its failures. */
function dropSocket(m: Model, now: number, fx: LinkEffect[], code: number, reason: string, closeIt = true) {
  if (m.live === null) return;
  if (closeIt) fx.push({ type: 'close', epoch: m.live, code, reason });
  const stable = m.upSince !== null && now - m.upSince >= STABLE_UP_MS;
  m.failures = stable ? 0 : m.failures + 1;
  m.live = null;
  m.socketNet = null;
  m.upSince = null;
  m.check = null;
  m.incoming = null;
  m.silentAt = null;
  m.renewAt = null;
  m.renewBy = null;
}

/** Rule 1: the old socket is closed and the dial starts at once; the user came back or the network changed, so no question is asked. */
function redialNow(m: Model, now: number, fx: LinkEffect[], code: number, reason: string) {
  if (holding(m, now)) return;
  cancelDial(m, fx);
  dropSocket(m, now, fx, code, reason);
  m.heldAt = null;
  forget(m);
  down(m, now, 'closed');
  dialAfter(m, now);
}

/** A restart inside the flap guard second is held and decided when the second ends. */
function restart(m: Model, now: number, fx: LinkEffect[], code: number, reason: string) {
  if (now < m.lastDialAt + FLAP_GUARD_MS) m.heldAt = m.lastDialAt + FLAP_GUARD_MS;
  else redialNow(m, now, fx, code, reason);
}

/** "none" and "unknown" name no network, so they are no change of network either. */
const named = (net: NetType | null) => net !== null && net !== 'none' && net !== 'unknown';
/** The dial or the socket belongs to another network than the one in use. */
const needsRestart = (m: Model) => named(m.net) && (m.dial ? m.net !== m.dial.net : m.live !== null && m.net !== m.socketNet);

function sendPing(m: Model, now: number, fx: LinkEffect[]) {
  const ms = answerMs(m, now);
  m.check = { epoch: m.live as number, startedAt: now, answerAt: now + ms };
  fx.push({ type: 'ping', epoch: m.live as number, answerMs: ms });
}

/** Rule 2: a ping, unless one is out already. */
function ask(m: Model, now: number, fx: LinkEffect[]) {
  if (m.live !== null && m.check === null) sendPing(m, now, fx);
}

function stopAll(m: Model, now: number, fx: LinkEffect[], reason: string) {
  cancelDial(m, fx);
  dropSocket(m, now, fx, CLOSE_NORMAL, reason);
  Object.assign(m, { state: 'idle', cause: null, dialAt: null, heldAt: null, failures: 0, slowDials: 0, refusals: 0, downSince: null });
  m.parkAt = null;
}

/** The link stops and says why; nothing dials again until it is wanted anew (or, for an account switched off, until the person comes back). */
function halt(m: Model, now: number, fx: LinkEffect[], reason: Halt, why: string) {
  stopAll(m, now, fx, why);
  m.halted = reason;
  fx.push({ type: 'halt', reason });
}

function failDial(m: Model, now: number, fx: LinkEffect[], code: number | undefined) {
  m.dial = null;
  // an account the relay has switched off never connects, so waiting would only show a hopeful line forever
  if (code === CLOSE_DISABLED) halt(m, now, fx, 'disabled', 'disabled');
  else if (code !== undefined && REFUSAL_CODES.has(code)) {
    down(m, now, 'refused');
    m.dialAt = null;
    dialAfter(m, now + refusalWait(m));
  } else if (code === 1013) {
    down(m, now, 'busy');
    m.dialAt = null;
    dialAfter(m, now + refusalWait(m));
  } else {
    down(m, now, 'dialFailed');
    redial(m, now, false);
    m.failures++;
  }
}

/** The socket is already dropped: a relay restart (1012) after a stable link spreads the redials, a refusal waits its own time. */
function closedByPeer(m: Model, now: number, fx: LinkEffect[], code: number | undefined) {
  if (code === CLOSE_DISABLED) return halt(m, now, fx, 'disabled', 'disabled');
  if (code !== undefined && (REFUSAL_CODES.has(code) || code === 1013)) {
    down(m, now, code === 1013 ? 'busy' : 'refused');
    m.dialAt = null;
    dialAfter(m, now + refusalWait(m));
    return;
  }
  down(m, now, 'closed');
  if (code === 1012 && m.failures === 0) dialAfter(m, now + Math.floor(rand(m) * RESTART_SPREAD_MS));
  else redial(m, now, false);
}

/** In the background with nothing left that needs the link: it stops once the short hold is over. */
function parkSoon(m: Model, now: number) {
  if (m.parkAt !== null && !m.waiting && m.urgent.length === 0) m.parkAt = Math.min(m.parkAt, Math.max(now + REST_MS, m.bgAt + PARK_MS));
}

const idleAt = (m: Model) => m.lastInbound + (m.lastInbound - m.lastActivity < IDLE_BUSY_WINDOW_MS ? IDLE_PING_MS : IDLE_PING_SLOW_MS);
const renewWait = (m: Model, now: number) => Math.max(1000, Math.min(RENEW_MAX_WAIT_MS, (m.expiresAt as number) - now - RENEW_EARLY_MS));

/** Deadlines a verdict hangs on: they wait one macrotask after their wake so messages already delivered are read first. */
function verdictDue(m: Model, now: number) {
  const tokenDead = m.expiresAt !== null && m.renewFails > 0 && now >= m.expiresAt + TOKEN_GRACE_MS;
  return (
    (m.dial !== null && now >= m.dial.deadlineAt) ||
    (m.check !== null && now >= m.check.answerAt) ||
    (m.silentAt !== null && now >= m.silentAt) ||
    (m.renewBy !== null && now >= m.renewBy) ||
    (m.live !== null && tokenDead)
  );
}

function takeVerdicts(m: Model, now: number, fx: LinkEffect[]) {
  if (m.dial && now >= m.dial.deadlineAt) {
    fx.push({ type: 'cancelDial', epoch: m.dial.epoch });
    m.slowDials++;
    failDial(m, now, fx, undefined);
  }
  if (m.check && now >= m.check.answerAt) {
    m.missed++;
    m.patientUntil = now + PATIENCE_FOR_MS;
    dropSocket(m, now, fx, CLOSE_CHECK, 'ping unanswered');
    down(m, now, 'checkFailed');
    redial(m, now, true);
  }
  if (m.silentAt !== null && now >= m.silentAt) {
    m.silentAt = null;
    ask(m, now, fx);
  }
  if (m.renewBy !== null && now >= m.renewBy) renewFailed(m, now);
  if (m.live !== null && m.expiresAt !== null && m.renewFails > 0 && now >= m.expiresAt + TOKEN_GRACE_MS) {
    dropSocket(m, now, fx, CLOSE_TOKEN, 'token expired');
    down(m, now, 'closed');
    redial(m, now, true);
  }
}

/** A failed renewal is tried again in place, with the dial's backoff, until the token and the relay's grace are both gone. */
function renewFailed(m: Model, now: number) {
  m.renewBy = null;
  m.renewAt = now + Math.floor(rand(m) * Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** m.renewFails));
  m.renewFails++;
}

/** Everything that is due and is not a verdict. */
function advance(m: Model, now: number, fx: LinkEffect[]) {
  if (m.parkAt !== null && now >= m.parkAt && m.bg) {
    stopAll(m, now, fx, 'background');
    m.parked = true;
  }
  if (m.heldAt !== null && now >= m.heldAt) {
    m.heldAt = null;
    if (needsRestart(m)) redialNow(m, now, fx, CLOSE_NET, 'network changed');
  }
  if (m.live !== null && m.renewAt !== null && now >= m.renewAt && m.renewBy === null) {
    m.renewBy = now + RENEW_ANSWER_MS;
    m.renewAt = null;
    fx.push({ type: 'renewToken' });
  }
  if (m.live !== null && !m.bg && m.check === null && m.silentAt === null && now >= idleAt(m)) sendPing(m, now, fx);
  if (m.upSince !== null && now >= m.upSince + STABLE_UP_MS) m.failures = 0;
  if (wanted(m) && m.state === 'down' && m.dial === null && m.dialAt !== null && now >= m.dialAt) {
    m.dialAt = null;
    m.lastDialAt = now;
    m.epoch++;
    m.dial = {
      epoch: m.epoch,
      startedAt: now,
      net: m.net,
      deadlineAt: now + Math.min(DIAL_MAX_MS, Math.max(DIAL_MIN_MS, 8 * (m.rtt ?? 0)) * 2 ** Math.min(m.slowDials, 2)),
    };
    fx.push({ type: 'dial', epoch: m.epoch, deadlineMs: m.dial.deadlineAt - now });
  }
}

function nextDeadline(m: Model, now: number): number | null {
  if (m.verdict) return now;
  const at: number[] = [];
  const add = (t: number | null) => t !== null && at.push(t);
  add(m.dial && m.dial.deadlineAt);
  add(m.state === 'down' && m.dial === null && wanted(m) ? m.dialAt : null);
  add(m.heldAt);
  add(m.check && m.check.answerAt);
  add(m.silentAt);
  add(m.bg ? m.parkAt : null);
  add(m.live !== null && m.failures > 0 && m.upSince !== null ? m.upSince + STABLE_UP_MS : null);
  add(m.live !== null && !m.bg && m.check === null && m.silentAt === null ? idleAt(m) : null);
  add(m.live !== null ? m.renewAt : null);
  add(m.renewBy);
  add(m.live !== null && m.expiresAt !== null && m.renewFails > 0 ? m.expiresAt + TOKEN_GRACE_MS : null);
  return at.length ? Math.min(...at) : null;
}

function handle(m: Model, e: LinkEvent, now: number, fx: LinkEffect[]) {
  switch (e.type) {
    case 'want': {
      m.wants = m.wants.filter((w) => w !== e.reason);
      m.urgent = m.urgent.filter((w) => w !== e.reason);
      if (!e.on) {
        if (m.wants.length === 0 && m.state !== 'idle') stopAll(m, now, fx, 'not wanted');
        else parkSoon(m, now);
        return;
      }
      m.wants = [...m.wants, e.reason];
      m.halted = null;
      if (m.bg && e.urgent) {
        m.urgent = [...m.urgent, e.reason];
        m.parked = false;
        m.parkAt = now + HOLD_MS;
      } else if (m.bg && m.state === 'idle') m.parked = true;
      if (m.state === 'idle' && !m.parked) begin(m, now, null);
      return;
    }
    case 'foreground': {
      m.bg = false;
      m.urgent = [];
      m.parkAt = null;
      m.lastActivity = now;
      m.parked = false;
      if (m.halted === 'disabled') m.halted = null;
      if (m.wants.length === 0 || m.halted) return;
      if (m.live !== null) {
        if (e.awayMs >= AWAY_MS && silent(m, now)) restart(m, now, fx, CLOSE_AWAY, 'away');
        else ask(m, now, fx);
      } else if (m.dial === null) {
        forget(m);
        begin(m, now, m.downSince);
      } else if (now >= m.dial.deadlineAt) restart(m, now, fx, CLOSE_AWAY, 'away');
      return;
    }
    case 'background':
      m.bg = true;
      m.bgAt = now;
      if (m.wants.length > 0 && !m.parked) m.parkAt = now + (m.waiting ? HOLD_MS : PARK_MS);
      return;
    case 'network': {
      const was = m.net;
      m.net = e.net;
      if (!wanted(m)) return;
      if (e.net === 'none') {
        if (was === 'none') return;
        // only the system's word: a live socket is asked, and one that is really gone fails by itself or does not answer
        if (m.live !== null) return ask(m, now, fx);
        cancelDial(m, fx);
        m.heldAt = null;
        down(m, now, 'offline');
        if (!holding(m, now)) m.dialAt = now + NO_NET_TRY_MS;
        return;
      }
      // what was dialled or opened while the system knew no network runs on the one it names now
      if (m.live !== null && !named(m.socketNet)) m.socketNet = e.net;
      if (m.dial && !named(m.dial.net)) m.dial = { ...m.dial, net: e.net };
      if (needsRestart(m)) restart(m, now, fx, CLOSE_NET, 'network changed');
      else if (m.live !== null) ask(m, now, fx);
      else if (m.dial === null && e.net !== was) {
        forget(m);
        begin(m, now, m.downSince);
      }
      return;
    }
    case 'incoming': {
      if (m.state !== 'up') return;
      const ms = Math.min(INCOMING_MAX_MS, Math.round((patience(m, now) * 2000 * e.bytes) / (m.download ?? GOODPUT_UNKNOWN)));
      m.incoming = { bytes: e.bytes, at: now, by: now + ms };
      if (m.check) m.check = { ...m.check, answerAt: m.check.answerAt + ms };
      if (m.silentAt !== null) m.silentAt += ms;
      return;
    }
    case 'progress':
      if (m.state !== 'up') return;
      if (m.incoming) {
        if (now > m.incoming.at) m.download = speed(m.download, m.incoming.bytes, now - m.incoming.at);
        m.incoming = null;
      }
      m.lastInbound = now;
      m.asked = 0;
      if (m.check) {
        m.check = null;
        m.missed = 0;
      } else if (!e.event) m.lastActivity = now; // the relay's word about a computer comes every half minute of an idle chat
      if (m.waiting) m.silentAt = now + budget(m);
      return;
    case 'waiting': {
      const was = m.waiting;
      m.waiting = e.on;
      m.queued = e.queuedBytes;
      if (e.on) {
        m.lastActivity = now;
        if (m.parkAt !== null) m.parkAt = Math.max(m.parkAt, m.bgAt + HOLD_MS);
        if (!was) m.asked = 0;
        if (!was && m.live !== null && m.check === null) m.silentAt = now + budget(m);
      } else {
        m.silentAt = null;
        parkSoon(m, now);
      }
      return;
    }
    case 'acked':
      if (e.bytes >= GOODPUT_SAMPLE_BYTES && e.ms > 0) m.goodput = speed(m.goodput, e.bytes, e.ms);
      return;
    case 'opened': {
      if (!m.dial || e.epoch !== m.dial.epoch) return;
      const took = now - m.dial.startedAt;
      // what was measured on another network says nothing of this one
      if (m.dial.net !== m.measuredOn) Object.assign(m, { rtt: null, goodput: null, download: null, measuredOn: m.dial.net });
      if (took > 0) m.rtt = blend(m.rtt, took / DIAL_ROUND_TRIPS);
      Object.assign(m, { live: e.epoch, socketNet: m.dial.net, state: 'up', cause: null, upSince: now, downSince: null, refusals: 0 });
      Object.assign(m, { dial: null, dialAt: null, lastInbound: now, lastActivity: now, expiresAt: e.hello.tokenExpiresAt, renewFails: 0 });
      m.slowDials = 0;
      m.renewAt = m.expiresAt === null ? null : now + renewWait(m, now);
      m.silentAt = m.waiting ? now + budget(m) : null;
      return;
    }
    case 'dialFailed':
      if (!m.dial || e.epoch !== m.dial.epoch) return;
      if (e.halt) {
        m.dial = null;
        halt(m, now, fx, e.halt, 'halted');
      } else failDial(m, now, fx, e.refusalCode ?? e.closeCode);
      return;
    case 'closed':
      if (e.epoch === m.dial?.epoch) {
        cancelDial(m, fx);
        failDial(m, now, fx, e.code);
      } else if (e.epoch === m.live) {
        dropSocket(m, now, fx, 0, '', false);
        closedByPeer(m, now, fx, e.code);
      }
      return;
    case 'pong':
      if (e.epoch !== m.live) return;
      m.lastInbound = now;
      if (!m.check) return;
      // an answer that waited behind an upload says nothing about the round trip
      if (!m.waiting || m.queued < GOODPUT_SAMPLE_BYTES) m.rtt = blend(m.rtt, now - m.check.startedAt);
      m.check = null;
      m.missed = 0;
      // the link is fine and the computer is busy: the next question waits twice as long, up to the idle time
      if (m.waiting) m.silentAt = now + Math.max(budget(m), Math.min(IDLE_PING_MS, SILENCE_MIN_MS * 2 ** ++m.asked));
      return;
    case 'tokenRenewed':
      if (m.renewBy === null && m.renewFails === 0) return;
      m.expiresAt = e.expiresAt;
      m.renewFails = 0;
      m.renewBy = null;
      m.renewAt = now + Math.max(RENEW_GAP_MS, renewWait(m, now));
      return;
    case 'tokenFailed':
      if (m.renewBy === null) return;
      if (e.unauthorized) {
        halt(m, now, fx, 'unauthorized', 'unauthorized');
      } else renewFailed(m, now);
      return;
    case 'wake': {
      const late = m.armed !== null && now - m.armed > LATE_WAKE_MS;
      m.armed = null;
      if (late && wanted(m) && !m.bg && silent(m, now)) return redialNow(m, now, fx, CLOSE_AWAY, 'late wake');
      if (m.verdict) {
        m.verdict = false;
        takeVerdicts(m, now, fx);
      } else m.verdict = verdictDue(m, now);
      return;
    }
  }
}

export function reduce(model: LinkModel, event: LinkEvent, now: number): { model: LinkModel; effects: LinkEffect[] } {
  const m: Model = { ...(model as Model) };
  const effects: LinkEffect[] = [];
  handle(m, event, now, effects);
  advance(m, now, effects);
  // a later deadline waits for the timer that is already set: a streaming reply would otherwise set a new one for every frame
  const next = nextDeadline(m, now);
  if (next !== null && (m.armed === null || next < m.armed)) {
    m.armed = next;
    effects.push({ type: 'wake', at: next });
  }
  return { model: m, effects };
}
