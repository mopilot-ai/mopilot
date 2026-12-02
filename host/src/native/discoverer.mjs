// Keeps the native-session index of one agent family current (#5576, Phase 4): scans through the family's adapter capability (list by stat, titles for the sessions that may be shown, what runs now), applies a scan, and rescans while someone listens. It sees rows and a capability, never an agent's file layout or id format, and it reads no transcript itself. No work without a consumer: it scans because a client that may see the rows listed them or is watching them, never in the background on its own.

/** How often the machine is scanned again while a client listens (a file watcher is not relied on: it differs by system and misses a folder made later). */
export const RESCAN_MS = 30_000;
/** How long a scan stays good for the next list (a client that lists twice in a row is not a second scan). */
export const FRESH_MS = 5_000;
/** How many sessions one call of the adapter finds titles for. */
export const TITLE_BATCH = 50;
/** How long one scan may take in all, and how long a list waits for it. */
export const DEADLINE_MS = 30_000;
export const WAIT_MS = 3_000;
/** How long one call of the adapter may take: one that hangs (a file on a dead mount) must not hold every later scan. */
export const STEP_MS = 10_000;

/**
 * @typedef {'claude' | 'codex' | `acp:${string}`} NativeFamily an agent family: the app harness id of an ACP agent (`acp:opencode`) is its own
 * @typedef {{ app: 'desktop' | 'terminal' | 'sdk' | null, busy: boolean | null }} Live `busy` null: the adapter cannot tell whether it works; `live()` answering null cannot say for any session
 * @typedef {{ family: NativeFamily, label?: string, list: (o?: { limit?: number, budgetMs?: number, shares?: (folder: string) => Promise<boolean>, roots?: () => Promise<string[]> }) => Promise<{ sessions: { id: string, createdAt: number, updatedAt: number, mayBeIn?: boolean, dir?: string }[], truncated: boolean, unplaced?: number, unreached?: number }>, titles: (ids: string[], dirs?: Map<string, string>) => Promise<Map<string, { title?: string, folder?: string, folderMissing?: boolean, format?: 'unknown', app?: 'desktop' | 'terminal' | 'sdk' }>>, live: () => Promise<Map<string, Live> | null>, read?: (id: string, o: { cursor?: string, limit: number, maxBytes: number, signal?: AbortSignal }) => Promise<{ items: any[], next?: string, end?: string, cut?: number }> }} NativeCapability what an agent's adapter offers the Host to find its sessions, and to read one's transcript a page at a time (host.native.read; the discoverer never calls it)
 * @param {object} o
 * @param {NativeCapability} o.cap
 * @param {{ replace: (family: NativeFamily, sessions: any[], o?: { partial?: boolean }) => void }} o.index the Host's native index
 * @param {(folder: string) => Promise<boolean>} [o.inRoots] whether a session's folder is one this Host shares: a session whose folder is not (or not yet known) is not listed, so a restriction hides what it cannot place
 * @param {() => Promise<string[]>} [o.roots] the folders this Host shares, as real paths: the adapter looks for a session's working folder only below them
 * @param {number} [o.deadlineMs] the most one scan may take in all, whatever its calls do (default 30 s): what it has by then is applied as a partial scan
 * @param {number} [o.waitMs] the most a list waits for a scan (default 3 s): the rows it has are served and the scan finishes behind it
 * @param {(message: string) => void} [o.report]
 * @param {number} [o.limit] the newest sessions kept (default 500)
 * @param {number} [o.budgetMs] the time the adapter's list may take, and again the titles after it (default 5 s each)
 * @param {number} [o.stepMs] the time one call of the adapter may take
 * @param {number} [o.freshMs]
 * @param {number} [o.rescanMs]
 * @param {() => number} [o.now]
 * @param {(fn: () => void, ms: number) => any} [o.every] a repeating timer (a test drives it)
 * @param {(timer: any) => void} [o.stopEvery]
 */
export function createNativeDiscoverer({
  cap,
  index,
  inRoots,
  roots,
  report,
  limit = 500,
  budgetMs = 5000,
  stepMs = STEP_MS,
  deadlineMs = DEADLINE_MS,
  waitMs = WAIT_MS,
  freshMs = FRESH_MS,
  rescanMs = RESCAN_MS,
  now = Date.now,
  every = setInterval,
  stopEvery = clearInterval,
}) {
  /** What was found of each session, and the last write it was found at. @type {Map<string, { at: number, title?: string, folder?: string, folderMissing?: boolean, format?: 'unknown', app?: 'desktop' | 'terminal' | 'sdk' }>} */
  const known = new Map();
  /** @type {Promise<boolean> | null} */
  let running = null;
  /** @type {any} */
  let timer = null;
  let closed = false;
  /** When the last scan that was applied ended. @type {number | null} */
  let lastAt = null;
  /** Whether the last failure was already reported (a machine that cannot be read says so once, not every 30 s). */
  let complained = false;

  /** @param {unknown} error */
  const fail = (error) => {
    if (complained) return;
    complained = true;
    report?.(`Native ${cap.family} sessions could not be scanned: ${error instanceof Error ? error.message : error}`);
  };
  /** The calls of the adapter that have not answered (by what they do): a call that hangs on a dead mount keeps running, so the next scan does not start another beside it. @type {Map<string, Promise<unknown>>} */
  const inflight = new Map();
  /** A call of the adapter that gives up after `stepMs`, and is not started again while an earlier one of its kind is still out. @template T @param {() => Promise<T>} call @param {string} what @returns {Promise<T>} */
  const within = (call, what) => {
    if (inflight.has(what)) return Promise.reject(new Error(`${what} is still waiting for an earlier call`));
    const started = call();
    const settled = started.then(
      () => undefined,
      () => undefined,
    );
    inflight.set(what, settled);
    void settled.then(() => inflight.get(what) === settled && inflight.delete(what));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${what} took too long`)), stepMs);
      t.unref?.();
      started.then(
        (v) => (clearTimeout(t), resolve(v)),
        (e) => (clearTimeout(t), reject(e)),
      );
    });
  };
  /** What the last scan could not do, for the list's answer: a failure of the family (with the adapter's own reason and words when it gave them) and sessions that could not be placed. @type {{ family: string, reason: string, words: string, action?: string }[]} */
  let problems = [];
  let hiddenSaid = false;

  /** @param {unknown} error @param {string} family */
  const problemOf = (error, family) => {
    const e = /** @type {{ reason?: unknown, words?: unknown, action?: unknown }} */ (error ?? {});
    return {
      family,
      reason: typeof e.reason === 'string' ? e.reason : 'failed',
      words: typeof e.words === 'string' ? e.words : `${familyName(family, cap.label)} sessions on this machine could not be read.`,
      // what a client can offer to do about it (the adapter names it: an id the app maps to a button), when there is one
      ...(typeof e.action === 'string' ? { action: e.action } : {}),
    };
  };

  async function run() {
    const started = now();
    const late = () => now() - started > deadlineMs;
    /** What this scan could not do: it replaces the last scan's only when it ends, so a list during a scan still sees the last. @type {typeof problems} */
    const noted = [];
    /** @type {Awaited<ReturnType<NativeCapability['list']>>} */
    let scan;
    try {
      scan = await within(
        () =>
          cap.list({
            limit,
            budgetMs,
            ...(inRoots ? { shares: (/** @type {string} */ folder) => inRoots(folder) } : {}),
            ...(roots ? { roots } : {}),
          }),
        'listing sessions',
      );
    } catch (error) {
      // a scan that failed is not applied: the rows stay as they were instead of emptying the list
      fail(error);
      problems = [problemOf(error, cap.family)];
      return false;
    }
    complained = false;
    const { sessions } = scan;
    /** @type {Map<string, Live> | null} */
    let live = null;
    try {
      live = await within(() => cap.live(), 'reading what runs');
    } catch (error) {
      // what runs is not known now: every row says so instead of idle
      fail(error);
    }
    // titles (a read of the conversation's head) only for sessions that may be shown, newest first, until all are known or the budget is spent
    const dirs = new Map(sessions.flatMap((s) => (s.dir ? [[s.id, s.dir]] : [])));
    const eligible = sessions.filter((s) => s.mayBeIn !== false);
    // the titles have a budget of their own: a slow list must not leave every new session untitled
    const titling = now();
    for (;;) {
      const stale = eligible.filter((s) => known.get(s.id)?.at !== s.updatedAt).slice(0, TITLE_BATCH);
      if (stale.length === 0 || now() - titling > budgetMs || late()) break;
      /** @type {Awaited<ReturnType<NativeCapability['titles']>>} */
      let found;
      try {
        found = await within(
          () =>
            cap.titles(
              stale.map((s) => s.id),
              dirs,
            ),
          'reading titles',
        );
      } catch (error) {
        fail(error);
        break;
      }
      for (const s of stale) known.set(s.id, { at: s.updatedAt, ...found.get(s.id) });
    }
    // on a scan that reached every session, what is no longer on the machine is forgotten, so the cache is as big as the list
    let partial = scan.truncated;
    if (!scan.truncated) {
      const ids = new Set(sessions.map((s) => s.id));
      for (const id of [...known.keys()]) if (!ids.has(id)) known.delete(id);
    }
    /** @type {Map<string, boolean | null>} */
    const placed = new Map();
    const rows = [];
    for (const s of sessions) {
      const k = known.get(s.id);
      if (inRoots) {
        const folder = k?.folder;
        if (!folder) continue;
        if (!placed.has(folder)) {
          if (late()) {
            // the scan has run out of time: the rest is not judged, so it is not removed either
            partial = true;
            continue;
          }
          // a folder that could not be judged (the call hung or failed) is neither inside nor outside: it is skipped, and the scan is partial so nothing it did not judge is removed
          placed.set(folder, await within(() => inRoots(folder), 'placing a folder').catch(() => null));
        }
        const verdict = placed.get(folder);
        if (verdict === null) {
          partial = true;
          continue;
        }
        if (!verdict) continue;
      }
      const l = live?.get(s.id);
      rows.push({
        family: cap.family,
        id: s.id,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        ...(k?.title ? { title: k.title } : {}),
        ...(k?.folder ? { folder: k.folder } : {}),
        ...(k?.folderMissing ? { folderMissing: true } : {}),
        ...(k?.format ? { format: k.format } : {}),
        // a process that may run it makes it running or unknown, never idle; no way to read what runs makes every row unknown
        running: live === null ? null : l ? l.busy : false,
        // the app that runs it now, else the one that made it when the agent says
        ...((l?.app ?? k?.app) ? { app: l?.app ?? k?.app } : {}),
      });
    }
    // sessions of a restricted Host that cannot be placed are not listed; say so, so a drifted or missing reader is not mistaken for an empty machine
    // a session never titled (the budget ran out, the read failed) is not reached, not one with no folder
    const hidden = eligible.filter((s) => known.has(s.id) && !known.get(s.id)?.folder).length + (scan.unplaced ?? 0);
    if (inRoots && hidden > 0) {
      noted.push({
        family: cap.family,
        reason: 'no_folder',
        words: `${hidden} ${familyName(cap.family, cap.label)} session${hidden === 1 ? ' has' : 's have'} no known folder, so ${hidden === 1 ? 'it is' : 'they are'} not listed.`,
      });
      if (!hiddenSaid) {
        hiddenSaid = true;
        report?.(`Native ${cap.family} sessions: ${hidden} have no known folder and are not listed under this Host's shared folders.`);
      }
    }
    // sessions the adapter did not reach in this scan (it ran out of what it may spend): not shown yet, and not mistaken for sessions with no folder
    const unreached = eligible.filter((s) => !known.has(s.id)).length + (scan.unreached ?? 0);
    if (inRoots && unreached > 0)
      noted.push({
        family: cap.family,
        reason: 'not_reached',
        words: `${unreached} ${familyName(cap.family, cap.label)} session${unreached === 1 ? ' was' : 's were'} not reached in this scan, so ${unreached === 1 ? 'it is' : 'they are'} not listed yet.`,
      });
    // a list its time budget cut short (or that ran out of folder listings) counted nothing it skipped: say that some may not be reached, as for a counted cut
    else if (inRoots && scan.truncated)
      noted.push({
        family: cap.family,
        reason: 'not_reached',
        words: `Some ${familyName(cap.family, cap.label)} sessions may not have been reached in this scan, so they may not be listed yet.`,
      });
    problems = noted;
    // a scan cut short (by its budget or its deadline) adds and updates, and removes nothing: what it did not reach is not gone
    if (!closed) index.replace(cap.family, rows, { partial });
    lastAt = now();
    return true;
  }

  const api = {
    /** One scan now (one at a time: a call while one runs joins it). Never throws. @returns {Promise<boolean>} whether the scan was applied */
    scan() {
      running ??= run()
        .catch((error) => (fail(error), false))
        .finally(() => {
          running = null;
        });
      return running;
    },
    /** A client that may see the rows listed them: a scan unless one ran lately (or is running, which it joins), waited for at most `waitMs`: past that the rows it has are served and the scan finishes behind the list. @returns {Promise<boolean>} */
    demand() {
      const scanned = running !== null ? running : lastAt !== null && now() - lastAt < freshMs ? Promise.resolve(true) : api.scan();
      return new Promise((resolve) => {
        const t = setTimeout(() => resolve(false), waitMs);
        t.unref?.();
        void scanned.then((ok) => (clearTimeout(t), resolve(ok)));
      });
    },
    /** What the last scan could not do, as the list's answer says it: a family that could not be read, sessions that could not be placed. */
    notes: () => problems.map((p) => ({ ...p })),
    /** A client that may see the rows is watching: scans now and then every `rescanMs` until `rest` or `stop`. */
    start() {
      if (timer || closed) return;
      void api.demand();
      const t = every(() => void api.scan(), rescanMs);
      t.unref?.();
      timer = t;
    },
    /** Nobody watches: the timer ends, what was found stays. */
    rest() {
      if (timer) stopEvery(timer);
      timer = null;
    },
    stop() {
      closed = true;
      api.rest();
    },
  };
  return api;
}

/** How a family is named to a person: an ACP agent by the label its adapter gives (`cap.label`, from the harness registry), never a fixed table. @param {string} family @param {string} [label] */
const familyName = (family, label) =>
  family === 'claude' ? 'Claude Code' : family === 'codex' ? 'Codex' : label || family.slice('acp:'.length);
