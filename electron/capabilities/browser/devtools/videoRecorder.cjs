// browser_record: a video (.mov, Motion JPEG) of one tab a chat's agent works on, from the tab's CDP screencast, written to the chat's upload folder as it records.
//
// Frames follow the GIF recorder's rule (gifRecorder.cjs): a page of a high-risk site, one with credentials in its address,
// a page with a password field (screencast frames can't be masked as screenshots are, so they are left out) and a tab the
// user signs in on or took over are never recorded. A tool call on the tab (hostPageGates.cjs touch) re-reads whether its
// page has a password field and restarts the screencast after the debugger let go (each turn end detaches it).
// A recording ends on stop, on its caps (MAX_MS, MAX_BYTES), or when the chat's turn ends: what was recorded is saved
// either way, and the next browser_record call says where.
const { noteIgnored } = require('../../../ignored.cjs');
const { PROBE_MS, credentialFieldIn } = require('../credentialProbe.cjs');
const { withTimeout } = require('../hostUtil.cjs');
const { MovWriter } = require('./movWriter.cjs');
const lease = require('../screencastLease.cjs');

const WIDTH = 1280;
/** At most one frame per GAP_MS (about 15 frames a second); a burst keeps its first. */
const GAP_MS = 66;
const MAX_MS = 10 * 60_000;
const MAX_BYTES = 512 * 1024 * 1024;
/** A tab whose screencast kept a frame in the last PAINT_MS paints: no screenshot is taken for it. */
const PAINT_MS = 1000;
/** A screenshot a tab does not answer in SNAP_MS is given up: a recording never holds up the agent's action for longer. */
const SNAP_MS = 2000;
const SCREENCAST = { format: 'jpeg', quality: 70, maxWidth: WIDTH, maxHeight: WIDTH * 2, everyNthFrame: 1 };

/**
 * @typedef {{ tab: any, writer: InstanceType<typeof MovWriter>, started: number, last: number, painted: number, skipped: number,
 *             listener: ((e: any, method: string, p: any, sessionId?: string) => void) | null, detached: (() => void) | null,
 *             dbg: any, why: string | null, over: boolean }} Recording
 *   last: when its last frame was kept; painted: when its tab's screencast last gave one; over: it is finished and takes no frame any more
 */

class VideoRecorder {
  /**
   * @param {{ images?: { fromBuffer: (buf: Buffer) => any } | null, riskOf?: (url: string) => { level: string, credentials?: boolean },
   *           now?: () => number, gapMs?: number, maxMs?: number, maxBytes?: number, follow?: boolean, snapshots?: boolean, snapMs?: number }} o
   *   follow: a tool call on another tab of a recorded chat moves the recording to that tab (the turn trace follows the agent);
   *   snapshots: a tool call on a tab that paints no frames (a background Chrome tab) takes one screenshot as its frame, as the GIF recorder does
   */
  constructor({
    images = null,
    riskOf = () => ({ level: 'normal' }),
    now = Date.now,
    gapMs = GAP_MS,
    maxMs = MAX_MS,
    maxBytes = MAX_BYTES,
    follow = false,
    snapshots = false,
    snapMs = SNAP_MS,
  }) {
    this.follow = follow;
    this.snapshots = snapshots;
    this.snapMs = snapMs;
    this.images = images;
    this.riskOf = riskOf;
    this.now = now;
    this.gapMs = gapMs;
    this.maxMs = maxMs;
    this.maxBytes = maxBytes;
    /** @type {Map<string, Recording>} chat -> its recording */
    this.chats = new Map();
    /** chat -> what the last recording that ended on its own saved (told by the next call) */
    this.ended = new Map();
    /** tab -> whether its page had a password field at its last tool call */
    this.passwords = new WeakMap();
  }

  /**
   * Starts recording `tab` into `file` (or into `writer`, anything with MovWriter's add, finish, width and bytes); a
   * recording the chat had is finished first and returned.
   */
  async start(/** @type {string} */ chatId, tab, /** @type {string} */ file, /** @type {any} */ writer = null) {
    const before = this.stop(chatId);
    /** @type {Recording} */
    const rec = {
      tab,
      writer: writer ?? new MovWriter(file),
      started: this.now(),
      last: 0,
      painted: 0,
      skipped: 0,
      listener: null,
      detached: null,
      dbg: null,
      why: null,
      over: false,
    };
    this.chats.set(chatId, rec);
    await this.touch(tab);
    return before;
  }

  /** Finishes the chat's recording; returns what it saved (null when nothing was recording or no frame was kept). */
  stop(/** @type {string} */ chatId, why = /** @type {string | null} */ (null)) {
    const rec = this.chats.get(chatId);
    if (!rec) return null;
    this.chats.delete(chatId);
    return this.finish(rec, why);
  }

  /** Takes the chat's recording out of the chat now, so a recording the chat starts next is not this one's to stop; `last(rec)` and `finish(rec)` end it. */
  release(/** @type {string} */ chatId) {
    const rec = this.chats.get(chatId) ?? null;
    this.chats.delete(chatId);
    return rec;
  }

  /** Finishes exactly `rec` (whatever the chat records now); returns what it saved. */
  finish(/** @type {Recording | null} */ rec, why = /** @type {string | null} */ (null)) {
    if (!rec) return null;
    rec.over = true;
    this.#uncast(rec);
    const out = rec.writer.finish();
    return { saved: out, skipped: rec.skipped, why: why ?? rec.why };
  }

  /** The chat's turn ended: its recording is finished and kept for the next call to tell. */
  endTurn(/** @type {string} */ chatId) {
    const r = this.stop(chatId, 'the turn ended');
    if (r) this.ended.set(chatId, r);
  }

  /** What the chat's last recording saved when it ended on its own, once. */
  takeEnded(/** @type {string} */ chatId) {
    const r = this.ended.get(chatId) ?? null;
    this.ended.delete(chatId);
    return r;
  }

  /** A tool call on `tab`: while it is recorded, re-reads its password fields and (re)starts its screencast. Never throws. */
  async touch(tab) {
    const rec = this.follow ? this.chats.get(tab.chatId) : [...this.chats.values()].find((r) => r.tab === tab);
    if (!rec) return;
    if (rec.tab !== tab) {
      // the agent moved to another tab of the chat: its frames from now on
      this.#uncast(rec);
      rec.tab = tab;
    }
    try {
      this.passwords.set(tab, await credentialFieldIn(tab, { ms: PROBE_MS, unreadable: true }));
      this.#cast(rec);
      if (this.snapshots) await this.#snap(rec);
    } catch (error) {
      noteIgnored('restart the screencast of a recorded tab', error);
    }
  }

  /**
   * One screenshot of the recorded tab as a frame, unless the tab painted one lately or its page may not be recorded. At most one
   * Page.captureScreenshot per call; `probe` reads the page's password fields again first (the turn's last frame, after the page may have changed).
   * One that comes back after the recording is finished is in no list and no size, so it is dropped.
   */
  async #snap(/** @type {Recording} */ rec, probe = false) {
    const tab = rec.tab;
    if (probe) this.passwords.set(tab, await credentialFieldIn(tab, { ms: PROBE_MS, unreadable: true }));
    if (!this.#allowed(tab) || (rec.painted && this.now() - rec.painted < PAINT_MS)) return;
    const shot = tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, optimizeForSpeed: true });
    const r = await withTimeout(shot, this.snapMs, () => null);
    // the recording ended, or moved to another tab, while the screenshot was taken
    if (!r?.data || rec.over || rec.tab !== tab) return;
    let jpeg = Buffer.from(r.data, 'base64');
    if (this.images) {
      const img = this.images.fromBuffer(jpeg);
      if (img.getSize().width > WIDTH) jpeg = img.resize({ width: WIDTH }).toJPEG(70);
    }
    this.frame(rec, jpeg);
  }

  /** The chat's turn is ending: a last frame of its recorded tab (or of the released `rec`) when it paints none, so the last action's result shows. Never throws. */
  async last(/** @type {string} */ chatId, /** @type {Recording | null} */ rec = this.chats.get(chatId) ?? null) {
    if (!rec || !this.snapshots) return;
    try {
      await this.#snap(rec, true);
    } catch (error) {
      noteIgnored('take the last frame of a recorded tab', error);
    }
  }

  #allowed(tab) {
    const risk = tab.url ? this.riskOf(tab.url) : null;
    return !tab.signin && !tab.takenOver && !this.passwords.get(tab) && !!risk && risk.level === 'normal' && !risk.credentials;
  }

  /** A screencast frame of the recorded tab. */
  frame(/** @type {Recording} */ rec, /** @type {Buffer} */ jpeg) {
    const at = this.now();
    if (at - rec.started > this.maxMs) return void this.#capped(rec, 'it reached 10 minutes');
    if (!this.#allowed(rec.tab)) return void rec.skipped++;
    if (rec.last && at - rec.last < this.gapMs) return;
    const fit = this.#fit(rec, jpeg);
    if (!fit || !rec.writer.add(fit, at)) return void rec.skipped++;
    rec.last = at;
    if (rec.writer.bytes > this.maxBytes) this.#capped(rec, 'it reached 512 MB');
  }

  /** The frame at the recording's first frame's width (the tab was resized, or it is wider). */
  #fit(/** @type {Recording} */ rec, /** @type {Buffer} */ jpeg) {
    const width = rec.writer.width;
    if (!width || !this.images) return jpeg;
    try {
      const img = this.images.fromBuffer(jpeg);
      return img.getSize().width === width ? jpeg : img.resize({ width }).toJPEG(70);
    } catch (error) {
      noteIgnored('fit a recorded frame to the video', error);
      return null;
    }
  }

  #capped(/** @type {Recording} */ rec, /** @type {string} */ why) {
    const chatId = [...this.chats].find(([, r]) => r === rec)?.[0];
    rec.why = why;
    if (chatId) this.ended.set(chatId, /** @type {any} */ (this.stop(chatId)));
  }

  /** The tab's screencast, once per CDP session, shared with the tab's other recorders (screencastLease.cjs; it ends when the debugger detaches; the next touch starts it again). */
  #cast(/** @type {Recording} */ rec) {
    const dbg = rec.tab.backend?.debugger;
    if (typeof dbg?.on !== 'function') return;
    if (rec.dbg !== dbg) {
      this.#uncast(rec);
      rec.dbg = dbg;
      rec.listener = (_e, method, p, sessionId) => {
        if (method !== 'Page.screencastFrame' || sessionId) return;
        rec.tab
          .send('Page.screencastFrameAck', { sessionId: p.sessionId })
          .catch((error) => noteIgnored('acknowledge a screencast frame', error));
        if (this.chats.get(rec.tab.chatId) !== rec) return;
        rec.painted = this.now();
        this.frame(rec, Buffer.from(p.data, 'base64'));
      };
      rec.detached = () => lease.detached(rec.tab);
      dbg.on('message', rec.listener);
      dbg.on('detach', rec.detached);
    }
    lease.acquire(rec.tab, rec, SCREENCAST);
  }

  #uncast(/** @type {Recording} */ rec) {
    if (rec.dbg) {
      rec.dbg.removeListener?.('message', rec.listener);
      rec.dbg.removeListener?.('detach', rec.detached);
    }
    lease.release(rec.tab, rec);
    rec.dbg = null;
    rec.listener = null;
    rec.detached = null;
  }
}

module.exports = { VideoRecorder, WIDTH, GAP_MS, MAX_MS, MAX_BYTES };
