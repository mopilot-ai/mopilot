// When the worktree cleanup rules run (hourly while idle, one at a time) and what they keep: the last 50 removals, which chats lost their folder, which were seen in each worktree, and which were deleted.
const fs = require('node:fs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { writeAtomic } = require('./fsutil.cjs');
const { worktreeRules, anyRule, rulesInBoth, NO_RULES } = require('../../shared/worktreeRules.mjs');

/** The first look waits out the app's first minute; then every few minutes, for one run an hour. */
const FIRST_MS = 60_000;
const POLL_MS = 300_000;
const RUN_MS = 3_600_000;
const KEPT = 50;
const CHATS_KEPT = 500;

/**
 * @typedef {import('./worktreeRules.cjs').Item} Item
 * @typedef {{ at: number, path: string, repo: string, branch: string, reason: string }} Removal
 * @typedef {{ lastRun: number, removals: Removal[], cleaned: Record<string, { path: string, branch: string }>,
 *   seen: Record<string, string[]>, used: Record<string, number>, deleted: string[], blocked?: string }} Ledger
 *   `used`: each chat's last use as it could last be told; `deleted`: the chats deleted, whose records stay on disk;
 *   `blocked`: why the last run could not look
 */

/** @param {string} file */
function createLedger(file) {
  /** @type {Ledger | null} */
  let held = null;
  const data = () => {
    if (held) return held;
    held = { lastRun: 0, removals: [], cleaned: {}, seen: {}, used: {}, deleted: [] };
    try {
      Object.assign(held, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      // none yet, or a damaged one: it only remembers, and forgetting removes nothing more
      noteIgnored('read what the worktree rules remember', error, ['ENOENT']);
    }
    return held;
  };
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeAtomic(file, JSON.stringify(data()));
    } catch (error) {
      noteIgnored('save what the worktree rules remember', error);
    }
  };
  /** The chats seen in the worktree at `key` (its canonical path). */
  const knownChats = (/** @type {string} */ key) => data().seen[key] ?? [];
  const noteChats = (/** @type {string} */ key, /** @type {string[]} */ ids) => {
    if (ids.length) data().seen[key] = [...new Set([...knownChats(key), ...ids])];
  };
  /** A deletion, saved at once: the deletion's own memory ends with the process, and the chat's record stays. */
  const noteDeleted = (/** @type {string[]} */ ids) => {
    data().deleted = [...new Set([...data().deleted, ...ids])];
    save();
  };
  const wasDeleted = (/** @type {string} */ id) => data().deleted.includes(id);
  /** Forget worktrees that are gone while their root is there: a root that can't be reached says nothing. */
  const forgetGone = () => {
    for (const key of Object.keys(data().seen))
      if (!fs.existsSync(key) && fs.existsSync(path.dirname(path.dirname(key)))) delete data().seen[key];
  };
  const used = {
    get: (/** @type {string} */ id) => data().used[id],
    set: (/** @type {string} */ id, /** @type {number} */ at) => void (data().used[id] = at),
  };
  return { data, save, knownChats, noteChats, noteDeleted, wasDeleted, forgetGone, used };
}

/**
 * @param {object} o
 * @param {ReturnType<typeof import('./worktreeRules.cjs').createRules>} o.rules
 * @param {ReturnType<typeof createLedger>} o.ledger
 * @param {() => { root: string | null, rules: unknown }} o.settings
 * @param {(p: string) => string} o.canonical
 * @param {(p: string) => boolean} o.restorable the folder setting still reaches this removed worktree
 * @param {() => boolean} o.idle
 * @param {() => Promise<boolean>} o.batteryLow
 * @param {(item: Item) => Promise<unknown>} o.ready before a removal: what needs the folder
 * @param {() => void} o.changed something was removed, or whether a run can look changed
 * @param {() => number} o.now
 * @param {(fn: () => void, ms: number) => any} o.setTimer
 * @param {(t: any) => void} o.clearTimer
 */
function createRuns(o) {
  let timer = null;
  let stopped = false;
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  /** Folders being removed now: a turn about to start there waits, then finds the folder gone and restores it. */
  const removing = new Map();
  /** One survey or run at a time. @template T @param {() => Promise<T>} job @returns {Promise<T>} */
  const inTurn = (job) => {
    const next = queue.then(job, job);
    // the caller hears the failure through `next`; the next job only waits for it to end
    queue = next.catch((error) => noteIgnored('wait for the worktree rules job before this one', error));
    return next;
  };

  const preview = (/** @type {unknown} */ wanted) =>
    inTurn(async () => {
      const { root } = o.settings();
      const items = root ? await o.rules.survey(root, worktreeRules(wanted)) : [];
      o.ledger.forgetGone();
      o.ledger.save();
      return items;
    });

  /** Why the rules could not act, shown under the setting until a run can look again. */
  const block = (/** @type {string | undefined} */ why) => {
    if (o.ledger.data().blocked === why) return;
    o.ledger.data().blocked = why;
    o.ledger.save();
    o.changed();
  };

  /** `rules` as far as the setting still says so: the person may have turned one off, or moved the folder, since. */
  const still = (/** @type {string} */ root, /** @type {import('../../shared/worktreeRules.mjs').WorktreeRules} */ rules) => {
    const now = o.settings();
    return now.root === root ? rulesInBoth(rules, worktreeRules(now.rules)) : NO_RULES;
  };

  /**
   * Remove what `wanted` takes away now; `only` limits it to the paths the person was shown.
   * @param {unknown} wanted
   * @param {string[] | null} only
   * @param {() => boolean} [go] asked before each removal
   */
  const run = (wanted, only, go = () => true) =>
    inTurn(async () => {
      const { root } = o.settings();
      const rules = worktreeRules(wanted);
      if (!root || !anyRule(rules) || (await o.batteryLow())) return [];
      o.ledger.data().lastRun = o.now();
      const found = await o.rules.survey(root, rules).catch((error) => {
        block(error.message);
        throw error;
      });
      block(undefined);
      o.ledger.forgetGone();
      /** @type {Item[]} */
      const removed = [];
      for (const { path: p } of found) {
        if (only && !only.includes(p)) continue;
        // asked again for each: a long run must stop with its rule, its battery and its quiet
        const left = still(root, rules);
        if (!anyRule(left) || !go() || (await o.batteryLow())) break;
        const at = o.canonical(p);
        /** @type {any} */
        let done;
        removing.set(at, new Promise((resolve) => (done = resolve)));
        try {
          const item = await o.rules.remove(root, p, left, o.ready);
          if (item) {
            removed.push(item);
            record(item);
            // saved and shown at once: quitting now must not lose what already went
            o.ledger.save();
            o.changed();
          }
        } catch (error) {
          noteIgnored('remove a worktree by its rule', error);
        } finally {
          removing.delete(at);
          done();
        }
      }
      o.ledger.save();
      return removed;
    });

  function record(/** @type {Item} */ item) {
    const data = o.ledger.data();
    const { path: p, repo, branch, reason } = item;
    data.removals = [{ at: o.now(), path: p, repo, branch, reason }, ...data.removals].slice(0, KEPT);
    for (const id of item.chats) data.cleaned[id] = { path: p, branch };
    data.cleaned = Object.fromEntries(Object.entries(data.cleaned).slice(-CHATS_KEPT));
    delete data.seen[o.canonical(p)];
  }

  /** The hourly run, when the app is idle and a rule is on. */
  async function tick() {
    const { rules } = o.settings();
    if (!anyRule(worktreeRules(rules)) || !o.idle() || o.now() - o.ledger.data().lastRun < RUN_MS) return;
    await run(rules, null, o.idle);
  }

  const schedule = (/** @type {number} */ ms) => {
    timer = o.setTimer(() => {
      tick()
        .catch((error) => noteIgnored('clean up worktrees by their rules', error))
        .finally(() => {
          if (!stopped) schedule(POLL_MS);
        });
    }, ms);
  };

  return {
    preview,
    run,
    tick,
    start: () => schedule(FIRST_MS),
    stop: () => {
      stopped = true;
      o.clearTimer(timer);
    },
    removals: () => o.ledger.data().removals,
    blocked: () => o.ledger.data().blocked ?? null,
    /** What a chat whose worktree a rule removed shows while the folder is gone and can be brought back. @param {string} chatId */
    cleaned: (chatId) => {
      const entry = Object.hasOwn(o.ledger.data().cleaned, chatId) ? o.ledger.data().cleaned[chatId] : null;
      return entry && !fs.existsSync(entry.path) && o.restorable(entry.path) ? entry : null;
    },
    /** While a removal of the folder `cwd` is in is under way, what resolves when it is over; else null. @param {string} cwd */
    settled: (cwd) => {
      if (!removing.size) return null;
      const at = o.canonical(cwd);
      for (const [dir, done] of removing) if (at === dir || at.startsWith(dir + path.sep)) return done;
      return null;
    },
  };
}

module.exports = { createLedger, createRuns, FIRST_MS, POLL_MS, RUN_MS, KEPT };
