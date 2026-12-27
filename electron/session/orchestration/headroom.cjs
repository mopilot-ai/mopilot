// Holding a new linked session while its harness is nearly out of usage (flag sessions.headroomHold): its brief waits in the journal, as one waiting for other sessions does, and goes once the harness has room again. A session the user starts from its card is never held.
const { clock } = require('../../platform/ports/clock.cjs');
const { LOW_CAPACITY } = require('../../../shared/remainingCapacity.mjs');
const { noteIgnored } = require('../../ignored.cjs');
const { parseKind } = require('../../../shared/harnessKind.mjs');

/** How often usage is read again while a session is held for it. */
const RECHECK_MS = 5 * 60_000;

/** How long a session stays held once its harness's usage cannot be read: a restart forgets the last reading. */
const UNREAD_MS = 15 * 60_000;

/**
 * How old a figure that holds a session may be when a read of it brings nothing new: from then on the usage counts as
 * not known. A harness not in use is read again once its figure is UNREAD_MS old, and the watch looks every RECHECK_MS,
 * so a read that works stays inside it. Age alone says nothing: after a restart or a sleep nothing has tried to read.
 */
const STALE_MS = UNREAD_MS + RECHECK_MS;

/** @typedef {{ harness: string, left: number, until: number | null, readAt?: number, unreadSince?: number }} Shortage left: whole percent; until: its reset, when it is out and the time is known; readAt: when the figure that holds it was read; unreadSince: no reading since */

/** When the watch last read each harness's usage, whether or not the read brought anything. @type {WeakMap<object, Map<string, number>>} */
const reads = new WeakMap();

/** Notes that usage of `kinds` was just read, or tried. @param {object} orch @param {string[]} kinds @param {number} at */
function noteRead(orch, kinds, at) {
  const seen = reads.get(orch) ?? new Map();
  for (const kind of kinds) seen.set(kind, at);
  reads.set(orch, seen);
}

/**
 * Why harness `kind` has no room for a new session now, or null when it has: the flag is off, it is billed per use, it
 * holds at least LOW_CAPACITY, or the reset it was out until has passed. A low figure, or being out with no known reset,
 * expires once a read tried when it was STALE_MS old left it as it was (one whose time is not known ages from when it
 * first held): a read that keeps failing leaves the old figure behind. Usage not known lets a new session start; one already `held`
 * stays until its known reset, or for UNREAD_MS while no reading comes.
 * @param {any} orch the Orchestrator
 * @param {string} kind
 * @param {Shortage} [held] what a waiting session was held for
 * @returns {Shortage | null}
 */
function shortageOf(orch, kind, held) {
  const { o } = orch;
  if (o.headroomHold?.() !== true) return null;
  const cap = o.quota?.(kind) ?? null;
  if (cap?.payPerUse) return null;
  // paused logins stay paused until the user resumes them: waiting for usage would only hold the session for nothing
  if (cap?.paused) return null;
  const now = o.now();
  const over = (/** @type {number | null} */ until) => until != null && until <= now;
  const readAt = o.quotaReadAt?.(kind) ?? held?.readAt ?? now;
  const stale = (reads.get(orch)?.get(kind) ?? -Infinity) - readAt >= STALE_MS;
  if (cap?.limited) {
    const until = o.quotaReset?.(kind) ?? null;
    if (until != null) return over(until) ? null : { harness: kind, left: 0, until };
    return stale ? null : { harness: kind, left: 0, until, readAt };
  }
  if (cap?.fraction != null)
    return cap.fraction >= LOW_CAPACITY || stale ? null : { harness: kind, left: Math.floor(cap.fraction * 100), until: null, readAt };
  if (!held) return null;
  if (held.until != null) return over(held.until) ? null : held;
  const unreadSince = held.unreadSince ?? now;
  return now - unreadSince >= UNREAD_MS ? null : { ...held, unreadSince };
}

/** The shortage in a sentence's words: "codex has 4% of its usage left". @param {Shortage} s */
const shortageWords = (s) => (s.left > 0 ? `${s.harness} has ${s.left}% of its usage left` : `${s.harness} is at its usage limit`);

/** What the session waits for, the waiting session itself aside (it stands in `after` when nothing else does). */
const othersOf = (/** @type {string[]} */ after, /** @type {string} */ chatId) => after.filter((id) => id !== chatId);

/** One pending read per Orchestrator. @type {WeakMap<object, unknown>} */
const armed = new WeakMap();

/**
 * While a session is held for usage, reads usage again after a while and settles the waiting sessions: nothing else may
 * happen in the app before the harness has room.
 * @param {any} orch @param {(orch: any) => void} settle
 */
function watchShortages(orch, settle) {
  if (armed.has(orch)) return;
  // an archived one waits on without a read of its own
  const held = Object.entries(orch.journal.data.dependants)
    .filter(([id]) => !orch.archived(id))
    .map(([, d]) => /** @type {{ usage?: Shortage }} */ (d).usage)
    .filter((s) => !!s);
  if (!held.length) return;
  const timer = clock.setTimeout(async () => {
    const kinds = [...new Set(held.map((s) => /** @type {Shortage} */ (s).harness))];
    try {
      await orch.o.refreshUsage?.(kinds);
    } catch (error) {
      noteIgnored('read the usage of a harness a session waits for', error);
    }
    noteRead(orch, kinds, orch.o.now());
    armed.delete(orch);
    orch.safely('settle the sessions that wait for usage', () => settle(orch));
  }, RECHECK_MS);
  /** @type {any} */ (timer)?.unref?.();
  armed.set(orch, timer);
}

/**
 * Reads the usage of the harnesses sessions wait for, so a reset or a refill is seen with nothing else going on: a basic
 * harness's plan, or each signed-in login of Claude Code or Codex.
 * @param {any} live main's late-bound state: identity (the registry) and basicUsage
 */
const usageReader = (live) => async (/** @type {string[]} */ kinds) => {
  // one login or harness that cannot be read never keeps the others from being read
  const quietly = async (/** @type {string} */ kind, /** @type {() => unknown} */ read) => {
    try {
      await read();
    } catch (error) {
      noteIgnored(`read the usage of ${kind}`, error);
    }
  };
  for (const kind of kinds) {
    const parsed = parseKind(kind);
    // as a surface asks: a harness not in use is otherwise read only hourly, and its figure would go stale
    if (parsed?.basic) await quietly(kind, () => live.basicUsage?.refresh(parsed.basic, 'surface'));
    else if (parsed)
      for (const i of live.identity?.instances(parsed.family) ?? [])
        if (i.status === 'ok' && i.billing === 'subscription')
          await quietly(kind, () => live.identity.driver(parsed.family)?.usage(i.account));
  }
};

/**
 * When the oldest figure behind harness `kind`'s usage was read (ms), as its identity driver says; null when none says.
 * A login out until a reset still ahead says nothing about age: the reset is what ends that.
 * @param {any} identity the registry @param {string} kind @param {number} now
 */
function readAtOf(identity, kind, now) {
  const parsed = parseKind(kind);
  if (!parsed) return null;
  const times = (identity?.instances(parsed.family) ?? []).flatMap((/** @type {any} */ i) => {
    const out = i.limited && i.limitedUntil > now;
    const plan =
      !out &&
      i.status === 'ok' &&
      (i.billing === 'subscription' || i.billing === 'harness') &&
      (!parsed.basic || i.account === parsed.basic);
    const at = plan ? identity.driver(parsed.family)?.readAt?.(i.account) : null;
    return typeof at === 'number' ? [at] : [];
  });
  return times.length ? Math.min(...times) : null;
}

/**
 * What the app gives the Orchestrator for the wait: the flag, a spent harness's reset, when its usage was read, and the
 * read of usage.
 * @param {any} live main's late-bound state
 * @param {(key: string) => boolean} isEnabled the app's flags
 * @param {(instances: any, kind: string) => number | null} resetOf autoHarness.cjs quotaResetOf
 */
const headroomDeps = (live, isEnabled, resetOf) => ({
  headroomHold: () => isEnabled('sessions.headroomHold'),
  quotaReset: (/** @type {string} */ kind) => resetOf(live.identity?.instances(parseKind(kind)?.family), kind),
  quotaReadAt: (/** @type {string} */ kind) => readAtOf(live.identity, kind, clock.now()),
  refreshUsage: usageReader(live),
});

module.exports = {
  shortageOf,
  noteRead,
  shortageWords,
  othersOf,
  watchShortages,
  usageReader,
  headroomDeps,
  RECHECK_MS,
  UNREAD_MS,
  STALE_MS,
};
