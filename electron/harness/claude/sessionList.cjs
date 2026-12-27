// The Claude Code session list in pages cut from one listing: the SDK's listSessions reads transcripts' heads and tails
// up to the end of the page asked for on every call, so paging a long history read the first pages' transcripts again
// for each later page, and every caller listing at launch (the sidebar, the auto-archive sweep) read them all again.
const { redactor } = require('../../../shared/secretRedact.cjs');
const { clock } = require('../../platform/ports/clock.cjs');

/** How long a listing serves the later pages of a read that started with it (and is kept in memory). */
const SNAPSHOT_MS = 10_000;
/** How long reads join a listing that has not answered: one that hangs is let go, and the reads after it list again. */
const RUNNING_MS = 60_000;
/** Every session in one call: with a limit the SDK keeps its newest-first scan of a few transcripts at a time. */
const EVERY = Number.MAX_SAFE_INTEGER;

/**
 * @typedef {{ sessionId: string, cwd?: string } & Record<string, unknown>} SessionSummary
 * @typedef {{ list: Promise<SessionSummary[]>, hung?: ReturnType<typeof setTimeout>, timer?: ReturnType<typeof setTimeout> }} Listing
 * @typedef {{ listSessions: (o: { limit: number, offset: number }) => Promise<SessionSummary[]> }} Sdk
 * @param {() => Promise<Sdk>} sdk
 * @param {(page: SessionSummary[]) => Promise<void>} backfill fills in what a page's sessions lack (their cwd)
 * @param {(sdk: any, full: () => Promise<any[]>) => Promise<SessionSummary[]>} [rows] every session, from what is kept of
 *   the transcripts (sessionRows.cjs); without it each pass is the SDK's full listing
 */
function createSessionList(sdk, backfill, rows) {
  /** The pass under way, which every reader joins. */
  /** @type {Listing | null} */
  let running = null;
  /** The listing the pages are cut from: running until it answers, then kept SNAPSHOT_MS. */
  /** @type {Listing | null} */
  let snapshot = null;

  function letGo(/** @type {Listing} */ entry) {
    if (running === entry) running = null;
    if (snapshot === entry) snapshot = null;
  }

  function start() {
    const every = async () => {
      const s = await sdk();
      const full = () => s.listSessions({ limit: EVERY, offset: 0 });
      return rows ? rows(s, full) : full();
    };
    /** @type {Listing} */
    const entry = { list: every() };
    running = entry;
    entry.hung = clock.setTimeout(() => letGo(entry), RUNNING_MS);
    entry.hung.unref?.();
    entry.list.then(
      () => {
        clock.clearTimeout(entry.hung);
        if (running === entry) running = null;
        if (snapshot !== entry) return;
        // the sessions are let go once no read can still be paging through them
        entry.timer = clock.setTimeout(() => letGo(entry), SNAPSHOT_MS);
        entry.timer.unref?.();
      },
      () => {
        // a failed listing serves no page after it: the next read lists again
        clock.clearTimeout(entry.hung);
        letGo(entry);
      },
    );
    return entry;
  }

  /** Every session as its transcript is now, or as a pass still running finds it; the pages' listing stays theirs. */
  const all = () => (running ?? start()).list;

  /**
   * A first page lists afresh, or joins a pass still running. A later page is cut from the listing its read's first page
   * took, so the pages also agree with one another; a page asked for once that listing was let go lists afresh.
   */
  function listing(offset) {
    if (snapshot && offset > 0) return snapshot.list;
    clock.clearTimeout(snapshot?.timer);
    snapshot = running ?? start();
    return snapshot.list;
  }

  /**
   * Sessions newest first, from `offset`; a limit of 0 or less takes the rest, as the SDK does.
   * @param {number} limit
   * @param {number} [offset]
   */
  async function page(limit, offset = 0) {
    const every = await listing(offset);
    const cut = every.slice(offset, limit > 0 ? offset + limit : undefined);
    await backfill(cut);
    // a title or first prompt an agent wrote a saved secret into says its name and dots
    return redactor.value(cut);
  }

  return Object.assign(page, { all });
}

module.exports = { createSessionList, SNAPSHOT_MS, RUNNING_MS, EVERY };
