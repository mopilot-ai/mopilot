// The trigger watcher: on a bounded interval it looks at each active triggered task's source, and each event not yet seen starts one run, once across restarts and every MoPilot sharing the ledger, because a run starts only after its event's key is claimed there; an item gone from two whole looks in a row is forgotten, so its coming back (a review asked for again) is a new event.
import { triggerOf, sourceOf, watchOf } from '../trigger.mjs';

/** How often sources are looked at. */
export const POLL_MS = 120_000;
/** The shortest interval a caller may ask for: sources are rate-limited per account. */
export const MIN_POLL_MS = 60_000;
/** How long a rate-limited source is left alone. */
export const BACKOFF_MS = 10 * 60_000;
/** How long an item must be gone (from every whole look) before it is forgotten: longer than a search index lags. */
export const FORGET_MS = 10 * 60_000;
/** The most runs one task starts in one look; the rest of a burst is recorded as skipped, never run later. */
export const MAX_FIRES = 3;

/**
 * @typedef {import('../trigger.mjs').TriggerEvent} TriggerEvent
 * @typedef {import('./githubEvents.mjs').Look} Look
 * @typedef {{ checkedAt?: number, firedAt?: number, error?: string | null, reason?: string | null, runError?: string | null, skipped?: number, present?: string[], gone?: Record<string, number> }} WatchStatus
 * `error` and `reason` say why the last look failed (cleared by one that worked); `runError` why the last run an event
 * started didn't start (cleared by the next that does); `present` the keys the last whole look found, `gone` those
 * whole looks have missed since when (missed by every whole look for FORGET_MS, they are forgotten).
 * @typedef {{
 *   seen: (taskId: string, key: string) => Promise<boolean>,
 *   claimEvent: (taskId: string, key: string, fields: object) => Promise<object | null>,
 *   setStatus: (taskId: string, patch: WatchStatus) => Promise<void>,
 *   status: (taskId: string) => Promise<WatchStatus>,
 *   forgetEvent: (taskId: string, key: string) => Promise<void>,
 * }} EventLedger
 */

/**
 * @param {object} o
 * @param {() => Promise<any[]>} o.list the tasks that may be watched (the caller leaves out what another runner fires)
 * @param {Record<'github' | 'linear', (trigger: any) => Promise<Look>>} o.sources each source's look for a trigger
 * @param {EventLedger} o.ledger
 * @param {(task: any, event: TriggerEvent) => Promise<unknown>} o.fire start the run (it records and tells the run itself)
 * @param {(task: any) => Promise<any>} [o.validate] the task as it is now, or null: one paused or edited during a look is not fired
 * @param {() => boolean} [o.enabled] the "run schedules" setting
 * @param {() => number} [o.now]
 * @param {number} [o.pollMs]
 * @param {(line: string) => void} [o.log]
 */
export function createTriggerWatcher({
  list,
  sources,
  ledger,
  fire,
  validate,
  enabled = () => true,
  now = Date.now,
  pollMs = POLL_MS,
  log = () => {
    /* no logger */
  },
}) {
  /** source -> when it may be looked at again (rate-limited) */
  const backoff = new Map();
  /** @type {Promise<unknown>} keeps looks in order */
  let chain = Promise.resolve();

  /** Whether a task is watched now: active, with a trigger MoPilot can watch, not waiting to switch apps, in no native app's store. @param {any} a */
  const watched = (a) => !!a && a.status === 'ACTIVE' && !a.transfer_from && !a.native_app && !!triggerOf(a);

  /** One task at one look. @param {any} task @param {Map<string, Promise<Look>>} looks @param {number} at */
  async function consider(task, looks, at) {
    const id = String(task.id);
    const trigger = /** @type {NonNullable<ReturnType<typeof triggerOf>>} */ (triggerOf(task));
    const source = sourceOf(trigger);
    if ((backoff.get(source) ?? 0) > at) return;
    // tasks with the same trigger share one look
    const query = JSON.stringify(trigger);
    if (!looks.has(query)) looks.set(query, sources[source](trigger));
    const look = /** @type {Look} */ (await looks.get(query));
    if (!look.ok) {
      if (look.reason === 'rate-limited') backoff.set(source, at + BACKOFF_MS);
      return ledger.setStatus(id, { checkedAt: at, error: look.error, reason: look.reason });
    }
    // which items are there now: a look that read every match (`complete`) tells what left, so what comes back is new
    const keys = look.events.map((e) => e.key);
    const before = await ledger.status(id);
    const presence = look.complete ? await rearm(id, before, keys, at) : {};
    const seed = `watch:${watchOf(task)}`;
    if (!(await ledger.seen(id, seed))) {
      // a new watch: what already matches happened before it, so it is seen, not run (then the watch is marked begun)
      for (const e of look.events) await ledger.claimEvent(id, e.key, { status: 'existing' });
      await ledger.claimEvent(id, seed, { status: 'watch' });
      return ledger.setStatus(id, { checkedAt: at, error: null, reason: null, ...presence });
    }
    const since = Number(task.trigger_from ?? task.created_at ?? 0);
    let fired = 0;
    let skipped = 0;
    /** @type {string | null} */
    let failure = null;
    // oldest first, so a burst runs the earliest events
    for (const e of [...look.events].reverse()) {
      if (await ledger.seen(id, e.key)) continue;
      // an event its source dates before the watch began (a check that failed before the trigger was set) is not new
      if (typeof e.at === 'number' && e.at <= since) {
        await ledger.claimEvent(id, e.key, { status: 'existing' });
        continue;
      }
      if (fired >= MAX_FIRES) {
        if (await ledger.claimEvent(id, e.key, { status: 'skipped', reason: 'too-many', what: e.what, url: e.url })) skipped++;
        continue;
      }
      // a pause, an edit or a deletion during the look owns what happens next: the next look sees the task as it is
      const current = validate ? await validate(task) : task;
      if (!watched(current) || watchOf(current) !== watchOf(task) || !enabled()) break;
      if (!(await ledger.claimEvent(id, e.key, { status: 'claimed', what: e.what, url: e.url }))) continue;
      fired++;
      try {
        await fire(current, e);
        failure = null;
      } catch (error) {
        // the run's own record and notice say why; the event is not run again (at most once, like a scheduled time)
        failure = `The run for “${e.what}” didn’t start: ${String(/** @type {Error} */ (error)?.message ?? error)}`;
        log(`triggered task ${id}: ${failure}`);
      }
    }
    if (skipped) log(`triggered task ${id}: ${skipped} more events in one look were recorded as skipped`);
    await ledger.setStatus(id, {
      checkedAt: at,
      error: null,
      reason: null,
      ...(fired ? { firedAt: at, runError: failure } : {}),
      ...(skipped ? { skipped } : {}),
      ...presence,
    });
  }

  /**
   * After a whole look: a key every whole look has missed for FORGET_MS is forgotten (wall-clock, so neither a search
   * index that lags nor two MoPilots looking seconds apart run an event again), and what this look found is kept.
   * @param {string} id @param {WatchStatus} before @param {string[]} keys @param {number} at
   */
  async function rearm(id, before, keys, at) {
    const now = new Set(keys);
    /** @type {Record<string, number>} */
    const gone = {};
    const missed = { ...Object.fromEntries((before.present ?? []).map((k) => [k, at])), ...(before.gone ?? {}) };
    for (const [key, since] of Object.entries(missed)) {
      if (now.has(key)) continue;
      if (at - since >= FORGET_MS) await ledger.forgetEvent(id, key);
      else gone[key] = since;
    }
    return { present: keys, gone };
  }

  async function check() {
    if (!enabled()) return;
    const at = now();
    /** @type {Map<string, Promise<Look>>} */
    const looks = new Map();
    for (const task of await list()) {
      if (!watched(task) || !enabled()) continue;
      try {
        await consider(task, looks, at);
      } catch (error) {
        log(`triggered task ${task.id}: a look failed: ${String(/** @type {Error} */ (error)?.message ?? error)}`);
      }
    }
  }

  /** Look once; looks never overlap. */
  function tick() {
    const next = chain.then(check);
    // the chain only keeps looks in order; the caller gets the failure through `next`
    chain = Promise.allSettled([next]);
    return next;
  }

  return {
    tick,
    /** Looks now and on the interval (never shorter than MIN_POLL_MS); the interval never keeps the process alive. @returns {() => void} */
    start() {
      const run = () => tick().catch((error) => log(`triggers: a look failed: ${String(error?.message ?? error)}`));
      void run();
      const timer = setInterval(run, Math.max(MIN_POLL_MS, pollMs));
      timer.unref?.();
      return () => clearInterval(timer);
    },
  };
}
