// What the imported usage counts for (importStore.cjs): each request id once over every transcript (a fork or a resume copies a
// session's history into a new file), kept by local day so a question about some days looks at those only, with nothing MoPilot
// recorded itself: a request whose key is in a raw day file (a Codex request's key is the live tap's, <thread>:<total>), or one of
// a session MoPilot ran up to that session's last request with usage (live spans, the same from raw days and from the rollup once
// they are folded). A request run elsewhere while MoPilot had the same session open is left out too: a small undercount, never a
// double count.
const { noteIgnored } = require('../ignored.cjs');
const { identityKey } = require('../../shared/identityKey.mjs');
const { countsUsage, usageRows } = require('../../shared/costSummary.mjs');
const { newer } = require('./importStore.cjs');

/**
 * Harnesses whose sessions are another's own, by the family whose files hold them: Claude Code's projects folder, Codex's rollouts (the
 * Codex ACP adapter's sessions are Codex threads). A family's spans are one session's whichever harness ran it.
 */
const FAMILY = new Map([
  ['claude-acp', 'claude'],
  ['host-claude', 'claude'],
  ['codex-acp', 'codex'],
]);
/**
 * Offsets from UTC whose dates cover every date a time has in some time zone (UTC−12 to UTC+14, the middle one for the date between
 * two midnights 26 hours apart): a day stem kept in one zone is one of them.
 */
const ZONE_OFFSETS_MS = [-12, 1, 14].map((h) => h * 3_600_000);
/** How many requests are looked at before other work gets a turn. */
const TURN = 20_000;

/**
 * @typedef {import('./rollup.cjs').Span} Span
 * @typedef {import('./importStore.cjs').Request} Request
 * @typedef {{ keys: Set<string>, spans: Map<string, Span>, spanless?: Set<string> }} LiveIndex what MoPilot recorded itself:
 *   request keys, each live session's span by spanKey(harness, session), and the rollup's days folded with no spans (rollup.cjs)
 * @typedef {'claude' | 'codex'} Source whose files: Claude Code's transcripts or Codex's rollouts
 * @typedef {{ claude: Request[], codex: Request[] }} Day
 */

/** A live session's key: a Claude Code session, or a Codex thread, is one session whichever harness ran it. @param {string} harness @param {string} session */
const spanKey = (harness, session) => identityKey(FAMILY.get(harness) ?? harness, session);

/** Two spans of one session as one. @param {Span | undefined} a @param {Span} b @returns {Span} */
const widen = (a, b) => (a ? { first: a.first < b.first ? a.first : b.first, last: a.last > b.last ? a.last : b.last } : b);

/**
 * The live sessions in some ledger lines: each session's first and last request that reported usage (a retry, a stop or an error
 * line carries none, and draws no span), by spanKey(harness, session). Raw days and folded ones draw them the same way, so a day's
 * total does not change when it is folded.
 * @param {any[]} lines @returns {Record<string, Span>}
 */
function liveSpans(lines) {
  /** @type {Record<string, Span>} */
  const out = {};
  for (const l of lines) {
    if (!countsUsage(l) || typeof l.session !== 'string' || typeof l.t !== 'string') continue;
    const key = spanKey(l.harness, l.session);
    out[key] = widen(out[key], { first: l.t, last: l.t });
  }
  return out;
}

/** Spans added into a map, widening the ones it holds. @param {Map<string, Span>} into @param {Record<string, Span>} spans */
function addSpans(into, spans) {
  for (const [key, span] of Object.entries(spans)) into.set(key, widen(into.get(key), span));
  return into;
}

/** Whether MoPilot recorded a request itself. @param {LiveIndex} live @param {Request} r @param {Source} [harness] */
function recorded(live, r, harness = 'claude') {
  if (live.keys.has(r[0])) return true;
  // a session MoPilot ran owns its requests up to its last recorded one: the ledger writes a request after the transcript holds it,
  // so the session's first request comes before the span's first line
  const span = live.spans.get(spanKey(harness, r[1]));
  return !!span && r[2] <= span.last;
}

/** What a local day depends on beside the time itself: the time zone's name and its two offsets of the year. */
function zoneKey() {
  const year = new Date().getFullYear();
  const offsets = [0, 6].map((month) => new Date(year, month, 1).getTimezoneOffset());
  return `${process.env.TZ ?? ''}|${Intl.DateTimeFormat().resolvedOptions().timeZone}|${offsets}`;
}

class ImportIndex {
  /**
   * @param {object} o
   * @param {InstanceType<typeof import('./importStore.cjs').ImportStore>} o.store
   * @param {(ms: number) => string} o.dayOf
   * @param {() => Promise<void>} o.pause
   */
  constructor(o) {
    this.o = o;
    /** @type {{ stamp: string, days: Map<string, Day>, complete: boolean } | null} */
    this.cache = null;
    /** @type {{ stamp: string, done: Promise<NonNullable<ImportIndex['cache']>> } | null} */
    this.building = null;
    /** the move of a single-file store that failed, and what it failed on @type {{ key: string, error: any } | null} */
    this.stuck = null;
  }

  /**
   * Moves a single-file store into the pieces. One that cannot be moved (no room, a folder that takes no write) stays where it
   * is and is read beside them; the move is tried again once it or the pieces changed, so it is not parsed at every question.
   * @returns {Promise<string>} the stamp of the single file still there, or ''
   * @throws {ImportUnreadable} the single file, the manifest or a part cannot be understood
   */
  async move() {
    const { store } = this.o;
    const single = await store.stat(store.legacy);
    if (!single) return '';
    const stamp = `${single.size}:${single.mtimeMs}`;
    const key = async () => `${stamp}|${await store.stamp()}`;
    if (this.stuck?.key !== (await key()))
      try {
        await store.migrate();
        return '';
      } catch (error) {
        noteIgnored('move the imported usage into parts', error);
        this.stuck = { key: await key(), error };
      }
    if (this.stuck?.error.content) throw this.stuck.error;
    return stamp;
  }

  /** The requests by local day, kept while the store and the time zone are unchanged. */
  async read() {
    const { store } = this.o;
    const single = await this.move();
    const stamp = `${await store.stamp()}|${single}|${zoneKey()}`;
    if (this.cache?.stamp === stamp) return this.cache;
    if (this.building?.stamp !== stamp) {
      const done = this.build(stamp, !!single).finally(() => {
        if (this.building?.done === done) this.building = null;
      });
      this.building = { stamp, done };
    }
    return this.building.done;
  }

  /** @param {string} stamp @param {boolean} moving a single-file store is still there, to be counted with the parts */
  async build(stamp, moving) {
    const { store, pause } = this.o;
    const manifest = await store.manifest();
    /** each id's request with the most output (a copy may hold one cut short), the first file's on a tie */
    const best = { claude: new Map(), codex: new Map() };
    const from = { claude: new Map(), codex: new Map() };
    /** @param {string} file @param {import('./importStore.cjs').ImportedFile} entry */
    const add = (file, entry) => {
      const harness = entry.harness ?? 'claude';
      for (const r of entry.requests) {
        const had = best[harness].get(r[0]);
        if (had && (r[5] < had[5] || (r[5] === had[5] && !(file < from[harness].get(r[0]))))) continue;
        best[harness].set(r[0], r);
        from[harness].set(r[0], file);
      }
    };
    /** the single file's transcripts that no part holds a read of at least as late */
    const single = (moving && (await store.single())) || Object.create(null);
    for (const name of await store.names(manifest)) {
      let files;
      try {
        files = await store.piece(name);
      } catch (error) {
        if (/** @type {any} */ (error).content) store.bad.add(name);
        throw error;
      }
      for (const [file, entry] of Object.entries(files)) {
        if (single[file] && newer(single[file], entry)) continue;
        delete single[file];
        add(file, entry);
      }
      await pause();
    }
    for (const [file, entry] of Object.entries(single)) add(file, entry);
    /** @type {Map<string, Day>} */
    const days = new Map();
    let n = 0;
    for (const harness of /** @type {const} */ (['claude', 'codex']))
      for (const r of best[harness].values()) {
        const day = this.o.dayOf(Date.parse(r[2]));
        let d = days.get(day);
        if (!d) days.set(day, (d = { claude: [], codex: [] }));
        d[harness].push(r);
        if (++n % TURN === 0) await pause();
      }
    this.cache = { stamp, days, complete: manifest.complete };
    return this.cache;
  }

  /**
   * The imported usage from `from` to `to`, left out what MoPilot recorded itself and days before `oldest` (the rollup's retention).
   * @param {{ from: string, to: string, oldest: string }} range @param {LiveIndex} live
   */
  async rows(range, live) {
    const { days } = await this.read();
    const asked = [...days.keys()].filter((d) => d >= range.from && d <= range.to && d >= range.oldest).sort();
    const out = [];
    const { spanless } = live;
    let n = 0;
    for (const day of asked) {
      const lines = [];
      for (const harness of /** @type {const} */ (['claude', 'codex']))
        for (const r of /** @type {Day} */ (days.get(day))[harness]) {
          if (recorded(live, r, harness)) continue;
          // on a day folded with no live sessions, what MoPilot recorded cannot be told apart: nothing imported counts on it, in
          // whichever time zone the day was folded
          if (spanless?.size) {
            const ms = Date.parse(r[2]);
            if (ZONE_OFFSETS_MS.some((o) => spanless.has(new Date(ms + o).toISOString().slice(0, 10)))) continue;
          }
          lines.push({
            harness,
            day,
            served: r[3] ?? undefined,
            pay: 'unknown',
            in: r[4],
            out: r[5],
            cacheRead: r[6],
            cacheWrite: r[7],
          });
        }
      out.push(...usageRows(lines, day));
      n += lines.length;
      if (n >= TURN) {
        n = 0;
        await this.o.pause();
      }
    }
    return out;
  }
}

module.exports = { ImportIndex, liveSpans, addSpans, spanKey, recorded };
