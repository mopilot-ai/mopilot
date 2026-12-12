// Basic-tier plan usage in main: each admitted harness with a reader here (planUsage/<id>.cjs, found by name) is read on
// the shared usage schedule, and a quota notice's reset holds it at its limit until then. Its windows feed the meters,
// and the identity registry's percent left and limit, which Auto and limit-continue read.
const { UsageRefresh } = require('../../identity/contract/usageRefresh.cjs');
const { clock } = require('../../platform/ports/clock.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { MAX_RESET_MS, UsageRequestError } = require('./common.cjs');
const { localReaderFor } = require('../localUsage/index.cjs');

/** How often the background tick asks each harness whether a read is due (the schedule decides). */
const TICK_MS = 60_000;
/** Where the shared schedule keeps a harness's local count, apart from its plan. @param {string} id */
const localKey = (id) => `${id} local`;
/** The files here that are not readers. */
const NOT_READERS = new Set(['common', 'index']);
/** Admission states whose harness keeps what was read of it: running, or being checked again for a moment. */
const KEPT_STATES = new Set(['admitted', 'checking']);

/**
 * @typedef {import('../../../shared/model/basicUsage').BasicUsage} BasicUsage
 * @typedef {{ id: string, state: string, bin?: string | null }} Admitted
 * @typedef {{ read: (ctx: import('./common.cjs').ReadContext) => Promise<import('./common.cjs').Reading>, drivesLimits?: boolean }} Reader
 *   drivesLimits false: its windows are shown, but don't say the harness is out (a plan only some of its models use)
 */

/**
 * The reader for harness `id`, or null when it has none.
 * @param {string} id @param {(m: string) => unknown} [req]
 * @returns {Reader | null}
 */
function readerFor(id, req = require) {
  if (!/^[a-z][a-z0-9-]*$/.test(id) || NOT_READERS.has(id)) return null;
  try {
    return /** @type {Reader} */ (req(`./${id}.cjs`));
  } catch (e) {
    // only the reader itself missing: a dependency of one that is missing is a fault, not a harness without a reader
    const first = String(/** @type {Error} */ (e)?.message).split('\n')[0];
    if (/** @type {{ code?: string }} */ (e)?.code === 'MODULE_NOT_FOUND' && first.includes(`'./${id}.cjs'`)) return null;
    throw e;
  }
}

class BasicUsageService {
  /**
   * @param {object} o
   * @param {() => Admitted[]} o.list the admission list
   * @param {() => Record<string, string | undefined>} o.env the login shell's environment
   * @param {string} o.home the user's home folder
   * @param {import('./common.cjs').ReadContext['fetch']} o.fetch
   * @param {import('./common.cjs').ReadContext['run']} o.run
   * @param {(payload: import('../../../shared/model/basicUsage').BasicUsagePayload) => void} [o.onChange]
   * @param {() => number} [o.now]
   * @param {(id: string) => Reader | null} [o.readers]
   * @param {(id: string) => import('../localUsage/index.cjs').LocalReader | null} [o.localReaders]
   */
  constructor(o) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.readers = o.readers ?? readerFor;
    this.schedule = new UsageRefresh({ now: this.now });
    /** @type {Map<string, BasicUsage>} */
    this.entries = new Map();
    /** @type {Map<string, Reader | null>} */
    this.found = new Map();
    this.localReaders = o.localReaders ?? localReaderFor;
    /** @type {Map<string, import('../../../shared/model/basicUsage').LocalUsage>} what each harness last counted here */
    this.locals = new Map();
    /** the count under way for each harness: forgotten when the harness is, so a count begun before a sign-out is dropped */
    this.counting = new Map();
    /** when each harness's current quota notice came (ms) */
    this.noticedAt = new Map();
    /** @type {ReturnType<typeof clock.setInterval> | null} */
    this.timer = null;
  }

  /** @param {string} id */
  #reader(id) {
    if (!this.found.has(id)) this.found.set(id, this.readers(id));
    return this.found.get(id) ?? null;
  }

  /** The admitted harnesses that have a reader. */
  readable() {
    return this.o
      .list()
      .filter((h) => h.state === 'admitted' && (this.#reader(h.id) || this.localReaders(h.id)))
      .map((h) => h.id);
  }

  /** What every window is sent: the harnesses still there (one signed out, turned off or removed leaves its figures behind). */
  payload() {
    this.#prune();
    const readable = this.readable();
    const partial = readable.filter((id) => this.#reader(id)?.drivesLimits === false);
    return { readable, partial, usage: Object.fromEntries(this.entries), local: Object.fromEntries(this.locals) };
  }

  /**
   * Forget what was read of a harness that signed out, was turned off, can't run or is gone: a sign-in after it may be
   * another account's. One being checked again (an update, a Re-check) keeps its figures and any notice's reset.
   */
  #prune() {
    const kept = new Set(
      this.o
        .list()
        .filter((h) => KEPT_STATES.has(h.state))
        .map((h) => h.id),
    );
    for (const id of new Set([...this.entries.keys(), ...this.locals.keys(), ...this.counting.keys()])) {
      if (kept.has(id)) continue;
      this.entries.delete(id);
      this.locals.delete(id);
      this.counting.delete(id);
      this.schedule.forget(localKey(id));
      this.noticedAt.delete(id);
      this.schedule.forget(id);
    }
  }

  #changed() {
    this.o.onChange?.(this.payload());
  }

  /**
   * Read harness `id`'s usage when the schedule says it is due for `reason`; its entry after, or null when it has no
   * reader or isn't admitted.
   * @param {string} id @param {import('../../identity/contract/usageRefresh.cjs').UsageReason} reason
   * @returns {Promise<BasicUsage | null>}
   */
  async refresh(id, reason) {
    const h = this.o.list().find((x) => x.id === id && x.state === 'admitted');
    const reader = h ? this.#reader(id) : null;
    if (!h) return null;
    // nothing waits for the count: it takes as long as the harness's CLI does, and is sent when it comes
    void this.#refreshLocal(h, reason).catch((/** @type {unknown} */ error) => noteIgnored(`count the local usage of ${id}`, error));
    if (!reader) return null;
    await this.schedule.refresh(id, { reason, hot: this.schedule.hot(id, null) }, async () => {
      const current = this.schedule.capture(id);
      const at = this.now();
      /** @type {import('./common.cjs').Reading} */
      let r;
      try {
        r = await reader.read(this.#context(h));
      } catch (error) {
        noteIgnored(`read the plan usage of ${id}`, error);
        // a request that didn't complete says which way, in fixed words; anything else is not shown as it is
        r = {
          state: 'error',
          reason: error instanceof UsageRequestError ? error.reason : 'The usage request failed',
        };
      }
      // the harness signed in or out while this read: it is the login before
      if (!current()) return;
      const before = this.entries.get(id);
      // a notice's reset holds until a reading started after it says otherwise (one under way when it came predates it)
      const kept = before?.limitedUntil && before.limitedUntil > this.now() ? { limitedUntil: before.limitedUntil } : {};
      if (r.state === 'success') {
        const newer = (this.noticedAt.get(id) ?? 0) < at;
        if (newer) this.noticedAt.delete(id);
        this.entries.set(id, {
          windows: r.windows,
          at,
          attemptedAt: at,
          fetchState: 'success',
          fetchError: null,
          plan: r.plan ?? null,
          ...(newer ? {} : kept),
        });
      } else if (r.state === 'unavailable') {
        this.entries.set(id, {
          windows: [],
          at,
          attemptedAt: at,
          fetchState: 'unavailable',
          fetchError: r.reason,
          plan: null,
          ...kept,
        });
      } else {
        // a failed read keeps the last good windows, with their own time
        this.entries.set(id, {
          windows: before?.windows ?? [],
          at: before?.at ?? 0,
          attemptedAt: at,
          fetchState: 'error',
          fetchError: r.reason,
          plan: before?.plan ?? null,
          ...kept,
        });
      }
      this.#changed();
      return r.state === 'error' ? { refused: true } : { measuredAt: at };
    });
    return this.entries.get(id) ?? null;
  }

  /**
   * Count what harness `h` did on this computer, when due (on the plan's schedule, under its own key). A failed count
   * keeps the last figures with their time; a harness that can't say drops them.
   * @param {Admitted} h @param {import('../../identity/contract/usageRefresh.cjs').UsageReason} reason
   */
  async #refreshLocal(h, reason) {
    const reader = this.localReaders(h.id);
    if (!reader) return;
    await this.schedule.refresh(localKey(h.id), { reason, hot: this.schedule.hot(h.id, null) }, async () => {
      const at = this.now();
      const token = Symbol(h.id);
      this.counting.set(h.id, token);
      /** @type {import('../localUsage/index.cjs').LocalReading} */
      let r;
      try {
        r = await reader.read(this.#context(h));
      } catch (error) {
        noteIgnored(`count the local usage of ${h.id}`, error);
        r = { state: 'error', reason: 'The usage count failed' };
      }
      this.#prune();
      if (this.counting.get(h.id) !== token) return { refused: true };
      this.counting.delete(h.id);
      if (r.state === 'error') return { refused: true };
      if (r.state === 'success') this.locals.set(h.id, { days: r.days, tokens: r.tokens, costUsd: r.costUsd, at });
      else this.locals.delete(h.id);
      this.#changed();
      return { measuredAt: at };
    });
  }

  /** What a reader of harness `h` is given. @param {Admitted} h */
  #context(h) {
    return { env: this.o.env(), home: this.o.home, now: this.now, fetch: this.o.fetch, run: this.o.run, bin: h.bin ?? null };
  }

  /** Every readable harness, when due for `reason`. @param {import('../../identity/contract/usageRefresh.cjs').UsageReason} reason */
  refreshAll(reason) {
    this.#prune();
    return Promise.all(
      this.readable().map((id) =>
        this.refresh(id, reason).catch((/** @type {unknown} */ error) => noteIgnored(`read the plan usage of ${id}`, error)),
      ),
    );
  }

  /** Harness `id` signed in or out: nothing read of the login before is kept. @param {string} id */
  forget(id) {
    this.entries.delete(id);
    this.noticedAt.delete(id);
    this.schedule.forget(id);
  }

  /** A turn ran on harness `id`: it is read as often as one in use for a while. @param {string} id */
  used(id) {
    this.schedule.used(id);
  }

  /**
   * A turn on harness `id` ran into its limit, and its notice said when it resets (ms): it is limited until then, and
   * read again right after. A reset not known, past or implausibly far changes nothing.
   * @param {string} id @param {number | null | undefined} resetsAt
   */
  limited(id, resetsAt) {
    const now = this.now();
    if (typeof resetsAt !== 'number' || !(resetsAt > now) || resetsAt - now > MAX_RESET_MS) return;
    const e = this.entries.get(id) ?? {
      windows: [],
      at: 0,
      attemptedAt: 0,
      plan: null,
    };
    this.entries.set(id, { ...e, limitedUntil: resetsAt });
    this.noticedAt.set(id, now);
    this.schedule.limited(id, resetsAt);
    this.#changed();
  }

  /**
   * What the identity registry's instance of harness `id` says: percent left of its tightest window still in its
   * period (null: not known), whether it is out until a reset, and when that reset is (all of its full windows' and
   * a notice's, the latest; absent when one isn't known). A window with no reset counts only from a reading that
   * succeeded: kept from before a failing read, nothing would ever end it. A reader whose plan only some of the
   * harness's models use (drivesLimits false) adds no figure here.
   * @param {string} id
   * @returns {{ left: number | null, limited: boolean, limitedUntil?: number }}
   */
  instanceFields(id) {
    const e = this.entries.get(id);
    const now = this.now();
    if (!e) return { left: null, limited: false };
    const counted = this.#reader(id)?.drivesLimits !== false && e.fetchState !== 'unavailable';
    const fresh = e.fetchState === 'success';
    const current = counted ? e.windows.filter((w) => (w.resetsAt ? w.resetsAt * 1000 > now : fresh)) : [];
    const left = current.length ? Math.min(...current.map((w) => Math.max(0, 100 - w.usedPercent))) : null;
    const full = current.filter((w) => w.usedPercent >= 100);
    const notice = e.limitedUntil && e.limitedUntil > now ? e.limitedUntil : null;
    if (!full.length && !notice) return { left, limited: false };
    const resets = [...full.map((w) => (w.resetsAt ? w.resetsAt * 1000 : null)), ...(notice ? [notice] : [])];
    const until = resets.every((t) => t !== null) ? Math.max(.../** @type {number[]} */ (resets)) : undefined;
    return {
      left: notice ? 0 : left,
      limited: true,
      ...(until ? { limitedUntil: until } : {}),
    };
  }

  /** When harness `id`'s plan was last read (ms), or null: not read yet. @param {string} id */
  readAt(id) {
    return this.entries.get(id)?.at || null;
  }

  /** Read on the background schedule until stopped. */
  start() {
    this.stop();
    this.timer = clock.setInterval(() => void this.refreshAll('background'), TICK_MS);
    /** @type {any} */ (this.timer)?.unref?.();
  }

  stop() {
    if (this.timer) clock.clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { BasicUsageService, readerFor, TICK_MS };
