// Each harness's session list as a paired phone's chats.recent reads it: the last good list at once, a refresh started behind it, and a deadline on the first read, so one slow or stuck harness (a busy disk, a stalled app server, an agent that never answers) never holds the phone's list.
const { noteIgnored, ignoring } = require('../ignored.cjs');

/** How long a list is served without asking again, how long a read that is still running is joined before it is let go, and how long a list that is out of date waits for its refresh. */
const FRESH_MS = 15_000;
const HUNG_MS = 60_000;
const WARM_WAIT_MS = 150;
/** How long the first read of a list (nothing kept yet) is waited for; the read goes on and the next list has it. */
const COLD_WAIT_MS = 1_500;

/**
 * What serves a harness's kept list. A phone takes what is kept, or no list yet, and is told of the rest (`changed`).
 * `waitMs` is for a caller that is told nothing later (the command line): it waits that long for the list as it was when
 * it asked, or newer, and never gets an older one.
 * @typedef {(archived: boolean, waitMs?: number) => Promise<any[]>} KeptList
 *
 * One read of a harness's list: `answer` is what it says itself, kept or not; `landed` settles once that is kept.
 * @typedef {{ answer: Promise<any[] | Error>, landed: Promise<void> }} Read
 */

/**
 * @template {Record<string, (archived: boolean) => Promise<any[]>>} S
 * @param {S} sources each harness's own list (app/ipc/chatList.cjs chatSources)
 * @param {{ now?: () => number, freshMs?: number, hungMs?: number, warmMs?: number, coldMs?: number, warm?: boolean, changed?: () => void, generation?: () => number }} [o]
 * @returns {{ [K in keyof S]: KeptList }}
 */
function createPhoneSources(sources, o = {}) {
  const now = o.now ?? Date.now;
  const generation = () => o.generation?.() ?? 0;
  const { freshMs = FRESH_MS, hungMs = HUNG_MS, warmMs = WARM_WAIT_MS, coldMs = COLD_WAIT_MS } = o;
  /** @type {Map<string, { list?: any[], at: number, error?: Error, running?: Read, since: number, generation: number, runningGeneration: number }>} */
  const kept = new Map();

  /** Waits for `p` at most `ms`: true when it ended first. @param {Promise<unknown>} p @param {number} ms */
  async function ended(p, ms) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    });
    const done = await Promise.race([p.then(() => true), late]);
    clearTimeout(timer);
    return done;
  }

  const tell = () => {
    try {
      o.changed?.();
    } catch (error) {
      // the list is served either way
      noteIgnored('tell paired phones their chat list changed', error);
    }
  };
  /** The sessions a list holds, in order: a read that finds the same ones changes nothing a phone shows. @param {any[]} list */
  const keysOf = (list) => list.map((c) => `${c.key}\u0000${c.title}\u0000${c.at}`).join('\u0001');

  /** Starts a read unless one is running (a hung one is let go), and keeps what it answers. */
  function refresh(/** @type {string} */ family, /** @type {boolean} */ archived) {
    const key = `${family}:${archived}`;
    const entry = kept.get(key) ?? { at: 0, since: 0, generation: -1, runningGeneration: -1 };
    const version = generation();
    kept.set(key, entry);
    if (entry.runningGeneration === version && entry.running && now() - entry.since < hungMs) return { entry, read: entry.running };
    entry.runningGeneration = version;
    entry.since = now();
    const answer = Promise.resolve()
      .then(() => sources[family](archived))
      .catch((error) => (error instanceof Error ? error : new Error(String(error))));
    /** @type {Read} */
    const read = {
      answer,
      landed: answer
        .then((list) => {
          // a read that was let go and lands after a newer one began is not kept over it
          if (entry.running !== read || generation() !== version) return;
          if (list instanceof Error) {
            entry.error = list;
            return;
          }
          const was = entry.list;
          entry.list = list;
          entry.generation = version;
          entry.at = now();
          entry.error = undefined;
          // a list that landed after its answer (the first read was too slow, or a refresh found more) is news to the phone's screen
          if (!was || keysOf(was) !== keysOf(list)) tell();
        })
        .finally(() => {
          if (entry.running === read) entry.running = undefined;
        }),
    };
    entry.running = read;
    return { entry, read };
  }

  const phone = /** @type {{ [K in keyof S]: KeptList }} */ (
    Object.fromEntries(
      Object.keys(sources).map((family) => [
        family,
        async (/** @type {boolean} */ archived, /** @type {number | undefined} */ waitMs) => {
          const last = kept.get(`${family}:${archived}`);
          if (last?.list && last.generation === generation() && now() - last.at < freshMs) return last.list;
          const { entry, read } = refresh(family, archived);
          const late = () => new Error(`${family} list timed out`);
          if (waitMs !== undefined) {
            // the read's own answer: a chat that changes meanwhile retires it for phones, which are told and ask again
            const said = (await ended(read.answer, waitMs)) ? await read.answer : late();
            if (said instanceof Error) throw said;
            return said;
          }
          // out of date: what is kept now, unless the refresh is quick; nothing kept yet: the read, up to a longer deadline
          await ended(read.landed, entry.list ? warmMs : coldMs);
          if (entry.list) return entry.list;
          throw entry.error ?? late();
        },
      ]),
    )
  );
  // read once now, so the first list a phone asks for after the app starts is not the first read
  if (o.warm) for (const family of Object.keys(sources)) phone[family](false).catch(ignoring(`warm the ${family} chat list`));
  return phone;
}

/**
 * Every harness's list, each an Error instead when it failed or is too slow: one harness failing leaves the others' chats.
 * @param {Record<string, KeptList>} sources from createPhoneSources
 * @param {boolean} archived @param {number} [waitMs]
 */
async function readAll(sources, archived, waitMs) {
  const families = Object.keys(sources);
  // the lists only ever reject with an Error
  const lists = await Promise.all(families.map((f) => sources[f](archived, waitMs).catch((/** @type {Error} */ e) => e)));
  return Object.fromEntries(families.map((f, i) => [f, lists[i]]));
}

module.exports = { createPhoneSources, readAll, FRESH_MS, HUNG_MS, WARM_WAIT_MS, COLD_WAIT_MS };
