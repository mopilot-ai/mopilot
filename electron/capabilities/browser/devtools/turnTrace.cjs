// The opt-in turn trace (#3571, G5): while the user has it on, each chat turn that uses the browser tools records the agent's tab as frames, each browser action with the frames before and after it, the network as a HAR and the console, into the chat's trace folder, for the Replay on that turn.
//
// A trace begins with the turn's first browser tool call (hostPageGates.cjs touch, or a recorded call) and ends with the
// chat's turn (onTurnEnd), where its trace.json is written; nothing is kept for a turn with no frame and no action.
// Frames follow the agent across the chat's tabs (VideoRecorder follow) under the GIF recorder's rule: high-risk pages,
// pages with a password field and sign-in are left out. The HAR redacts as browser_har does. Action arguments keep no
// typed text: a text or value argument is kept as its length.
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { mkdirPrivate } = require('../../../platform/privateFiles.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { VideoRecorder } = require('./videoRecorder.cjs');
const { HarRecorder } = require('./harRecorder.cjs');
const { FrameFiles } = require('./frameFiles.cjs');
const { evictOldest, deleteAllTraces } = require('./traceBudget.cjs');
const { prefixUnits } = require('../../../../shared/textPrefix.mjs');
const { writePrivate } = require('../../../platform/fsutil.cjs');

/** About four frames a second, at most MAX_FRAMES a turn, MAX_MS long. */
const GAP_MS = 250;
const MAX_FRAMES = 1200;
const MAX_MS = 60 * 60_000;
const MAX_ACTIONS = 500;
/** Traces a chat keeps (the oldest go first). */
const KEEP = 20;
/** One trace's frames are thinned out past this many bytes, and all saved traces together keep to TOTAL_BYTES (the oldest go first). */
const MAX_TRACE_BYTES = 64 * 1024 * 1024;
const TOTAL_BYTES = 512 * 1024 * 1024;
// what a page is given (typed text, a field's value, a script), not what the agent searches for
const TEXT_ARG = /^(text|value|password|code|script|expression)$/i;

/** A tool call's arguments as a trace keeps them: no typed text, short. */
function argsOf(/** @type {any} */ args) {
  if (!args || typeof args !== 'object') return {};
  return Object.fromEntries(
    Object.entries(args)
      .slice(0, 12)
      .map(([k, v]) => [
        k,
        typeof v === 'string'
          ? TEXT_ARG.test(k)
            ? `<${v.length} chars>`
            : prefixUnits(v, 200)
          : Array.isArray(v)
            ? `[${v.length}]`
            : v && typeof v === 'object'
              ? '{…}'
              : v,
      ]),
  );
}

/**
 * @typedef {{ id: string, dir: string, started: number, frames: InstanceType<typeof FrameFiles>, actions: any[], tabs: Set<any>, dropped: number,
 *             thinned: ((count: number) => number)[] }} Trace
 *   thinned: one entry per thinning of the frames, mapping a frame count from before it to after (steps in flight remap theirs)
 */

class TurnTraces {
  /**
   * @param {{ enabled: () => boolean, root: (chatId: string) => string | null, riskOf?: (url: string) => { level: string, credentials?: boolean },
   *           images?: any, now?: () => number, onSaved: (chatId: string, summary: any) => void,
   *           maxTraceBytes?: number, totalBytes?: number, base?: string }} o
   *   root: the chat's trace folder (chatFolders.cjs browser-traces), or null when it has none; base: the folder of all of them (Delete all replays)
   */
  constructor({
    enabled,
    root,
    riskOf = () => ({ level: 'normal' }),
    images = null,
    now = Date.now,
    onSaved,
    maxTraceBytes = MAX_TRACE_BYTES,
    totalBytes = TOTAL_BYTES,
    base = '',
  }) {
    this.o = { enabled, root, now, onSaved, maxTraceBytes, totalBytes, base };
    // a background Chrome tab paints no frames: each tool call on it takes one screenshot instead (the GIF recorder's way)
    this.video = new VideoRecorder({ images, riskOf, now, gapMs: GAP_MS, maxMs: MAX_MS, follow: true, snapshots: true });
    this.har = new HarRecorder({ riskOf, now });
    /** @type {Map<string, Trace>} chat -> its running trace */
    this.chats = new Map();
    /** @type {Map<string, string>} window -> the trace folder its Replay shows (it is never deleted for size or age) */
    this.watched = new Map();
    /** @type {Set<string>} folders of traces whose turn ended and whose trace.json is not written yet (still held by endTurn) */
    this.saving = new Set();
    /** @type {Map<string, number>} trace folder -> how many Save as GIF runs read it now */
    this.reading = new Map();
    /** @type {Set<string>} traces saved during the running eviction chain: none of them goes in it */
    this.fresh = new Set();
    this.evicting = false;
    this.evictAgain = false;
    /** @type {Promise<void>} resolves when the running size eviction is done */
    this.evicted = Promise.resolve();
  }

  /** The chat's running trace, begun now when the user has traces on (its frames and HAR start with the first tab). */
  #begin(/** @type {string} */ chatId) {
    const have = this.chats.get(chatId);
    if (have && !this.o.enabled()) {
      // switched off in the middle of the turn: nothing more is captured and what was is deleted
      this.#abandon(chatId, have);
      return null;
    }
    if (have || !this.o.enabled()) return have ?? null;
    const root = this.o.root(chatId);
    if (!root) return null;
    const started = this.o.now();
    const id = new Date(started).toISOString().replace(/[:.]/g, '-');
    const dir = path.join(root, id);
    mkdirPrivate(dir);
    /** @type {Trace} */
    const t = { id, dir, started, frames: /** @type {any} */ (null), actions: [], tabs: new Set(), dropped: 0, thinned: [] };
    t.frames = new FrameFiles(dir, MAX_FRAMES, this.o.maxTraceBytes, (map) => {
      t.thinned.push(map);
      for (const a of t.actions) {
        a.before = map(a.before);
        a.after = map(a.after);
      }
    });
    this.chats.set(chatId, t);
    return t;
  }

  /** Ends a running trace without saving it: its recordings stop and its folder goes (in the background, after its thinned files). */
  #abandon(/** @type {string} */ chatId, /** @type {Trace} */ t) {
    this.chats.delete(chatId);
    this.video.stop(chatId);
    this.har.stop(chatId);
    this.saving.add(t.dir);
    void t.frames.settled
      .then(() => fs.promises.rm(t.dir, { recursive: true, force: true }))
      .catch((error) => noteIgnored('delete an abandoned browser turn trace', error))
      .finally(() => this.saving.delete(t.dir));
  }

  /** A tool call on `tab` passed its page gate: its turn's trace begins, or takes the tab up. Never throws. */
  async touch(tab) {
    try {
      const t = this.#begin(tab.chatId);
      if (!t) return;
      const first = !t.tabs.size;
      t.tabs.add(tab);
      if (first) {
        await this.video.start(tab.chatId, tab, '', t.frames);
        await this.har.start(tab.chatId, tab);
        return;
      }
      await this.video.touch(tab);
      await this.har.touch(tab);
    } catch (error) {
      noteIgnored('trace a browser turn', error);
    }
  }

  /** A browser tool's definition whose calls a running trace records (before and after frames, how it went). */
  wrap(/** @type {{ name: string, handler: (args: any, ctx: any) => any }} */ tool) {
    if (!/^(browser|chrome)_/.test(tool.name)) return tool;
    const handler = tool.handler;
    return {
      ...tool,
      handler: async (/** @type {any} */ args, /** @type {any} */ ctx) => {
        // a call begins the turn's trace itself: a navigation runs before any page gate
        const t = ctx?.chatId ? this.#begin(ctx.chatId) : null;
        const t0 = this.o.now();
        const at0 = t ? t.thinned.length : 0;
        const before0 = t ? t.frames.frames.length : 0;
        const note = (/** @type {string | null} */ error) => {
          const now = t;
          if (!now) return;
          if (now.actions.length >= MAX_ACTIONS) return void now.dropped++;
          now.actions.push({
            tool: tool.name,
            args: argsOf(args),
            at: t0,
            ms: this.o.now() - t0,
            ok: !error,
            error,
            // a thinning during the call moved the frame counts
            before: now.thinned.slice(at0).reduce((n, map) => map(n), before0),
            after: now.frames.frames.length,
          });
        };
        let out;
        try {
          out = await handler(args, ctx);
        } catch (e) {
          note(prefixUnits(String(/** @type {any} */ (e)?.message ?? e).split('\n')[0], 300));
          throw e;
        }
        note(null);
        return out;
      },
    };
  }

  /** A registry whose register() wraps the browser tools it is given (as the routine recorder's does). */
  recording(/** @type {{ register: (tool: any) => () => void }} */ registry) {
    return new Proxy(registry, {
      get: (target, prop) =>
        prop === 'register' ? (/** @type {any} */ tool) => target.register(this.wrap(tool)) : Reflect.get(target, prop),
    });
  }

  /** The chat's turn ended: its trace is written (trace.json, network.har) and told; an empty one is removed. */
  async endTurn(/** @type {string} */ chatId) {
    const t = this.chats.get(chatId);
    if (!t) return null;
    if (!this.o.enabled()) {
      this.#abandon(chatId, t);
      return null;
    }
    this.chats.delete(chatId);
    // between here and its trace.json the trace is in no map: another chat's eviction must not take it
    this.saving.add(t.dir);
    // the turn's recordings leave the chat before anything is awaited: the chat's next turn may start its own meanwhile
    const rec = this.video.release(chatId);
    const har = this.har.stop(chatId);
    // a last frame of a tab that paints none, so the last step's result shows
    await this.video.last(chatId, rec);
    const shot = this.video.finish(rec)?.saved ?? null;
    try {
      if (!shot && !t.actions.length) {
        fs.rmSync(t.dir, { recursive: true, force: true });
        return null;
      }
      const ended = this.o.now();
      // a turn whose calls never reached a tab (a refused navigation) has steps but no HAR
      const log = har ? await this.har.har(har, '1') : null;
      const harText = log ? JSON.stringify(log) : '';
      if (log) writePrivate(path.join(t.dir, 'network.har'), harText, fs);
      await t.frames.settled;
      // the setting went off while the last frame or the network log was on its way: nothing of the turn is kept
      if (!this.o.enabled()) {
        await fs.promises.rm(t.dir, { recursive: true, force: true });
        return null;
      }
      const console = [...t.tabs].flatMap((tab) =>
        // a tab with no console buffer (a remote Host's) has nothing to add
        (tab.console ?? [])
          .filter((c) => c.at >= t.started && c.at <= ended)
          .map((c) => ({ at: c.at, level: c.level, text: prefixUnits(String(c.text), 500) })),
      );
      const trace = {
        version: 1,
        id: t.id,
        startedAt: t.started,
        endedAt: ended,
        width: shot?.width ?? 0,
        height: shot?.height ?? 0,
        frames: t.frames.frames,
        actions: t.actions,
        droppedActions: t.dropped,
        console: console.sort((a, b) => a.at - b.at).slice(-500),
        requests: log ? log.log.entries.length : 0,
        har: log ? 'network.har' : null,
        // what the trace occupies on disk, for the total cap
        bytes: t.frames.bytes + Buffer.byteLength(harText),
      };
      // written last and whole: a trace.json that exists is complete (list() reads only those)
      writePrivate(path.join(t.dir, 'trace.json'), JSON.stringify(trace), fs);
      await this.#prune(path.dirname(t.dir));
      this.#evict(path.dirname(path.dirname(t.dir)), t.dir);
      const summary = { id: t.id, startedAt: t.started, endedAt: ended, frames: trace.frames.length, actions: t.actions.length };
      this.o.onSaved(chatId, summary);
      return summary;
    } catch (error) {
      noteIgnored('save a browser turn trace', error);
    } finally {
      this.saving.delete(t.dir);
    }
    return null;
  }

  /** The trace folders that stay whatever their age or size: those being recorded and those a Replay shows. */
  #held() {
    return new Set([...[...this.chats.values()].map((t) => t.dir), ...this.saving, ...this.reading.keys(), ...this.watched.values()]);
  }

  /** At most KEEP traces in a chat's folder: the oldest go (deleted without blocking the main process). */
  async #prune(/** @type {string} */ root) {
    const held = this.#held();
    const ids = fs.readdirSync(root).sort();
    for (const id of ids.slice(0, Math.max(0, ids.length - KEEP))) {
      const dir = path.join(root, id);
      if (!held.has(dir)) await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * All saved traces together keep to the total cap: the oldest of every chat go. One run at a time (a request made during
   * one runs again after it); it never waits for another chat's turn. `fresh` (the trace just saved) stays.
   */
  #evict(/** @type {string} */ base, /** @type {string} */ fresh) {
    // every trace saved while a run is going stays through the runs that follow it, not only the first's
    this.fresh.add(fresh);
    if (this.evicting) {
      this.evictAgain = true;
      return;
    }
    this.evicting = true;
    this.evicted = evictOldest({ base, cap: this.o.totalBytes, keep: () => new Set([...this.#held(), ...this.fresh]) })
      .catch((error) => noteIgnored('keep browser turn traces to their total size', error))
      .then(() => {
        this.evicting = false;
        if (!this.evictAgain) return void this.fresh.clear();
        this.evictAgain = false;
        this.#evict(base, fresh);
      });
  }

  /** The window `owner` shows trace `id` of `chatId` in its Replay (null: it closed it): that trace is kept while shown. */
  watch(/** @type {string} */ owner, /** @type {string} */ chatId, /** @type {string | null} */ id) {
    const root = chatId ? this.o.root(chatId) : null;
    if (!root || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return void this.watched.delete(owner);
    this.watched.set(owner, path.join(root, id));
  }

  /** Runs `fn` with the trace `id` of `chatId` held (it is not deleted for age or size meanwhile); undefined when the chat or id is not a trace's. */
  async holding(/** @type {string} */ chatId, /** @type {string} */ id, /** @type {(dir: string) => Promise<any>} */ fn) {
    const root = this.o.root(chatId);
    if (!root || !/^[\w-]+$/.test(id)) return undefined;
    const dir = path.join(root, id);
    this.reading.set(dir, (this.reading.get(dir) ?? 0) + 1);
    try {
      return await fn(dir);
    } finally {
      const left = /** @type {number} */ (this.reading.get(dir)) - 1;
      if (left) this.reading.set(dir, left);
      else this.reading.delete(dir);
    }
  }

  /** Deletes every saved trace but the ones being recorded, written, watched or saved as a GIF; says how many went and stayed. Works with turn replays off. */
  async deleteAll() {
    if (!this.o.base) return { deleted: 0, kept: 0 };
    return deleteAllTraces({ base: this.o.base, keep: this.#held() });
  }

  /** The chat's saved traces, newest last: each trace.json with its folder (frame files are under it). */
  list(/** @type {string} */ chatId) {
    const root = this.o.root(chatId);
    if (!root || !fs.existsSync(root)) return [];
    return fs
      .readdirSync(root)
      .sort()
      .flatMap((id) => {
        try {
          return [{ ...JSON.parse(fs.readFileSync(path.join(root, id, 'trace.json'), 'utf8')), dir: path.join(root, id) }];
        } catch (error) {
          // a trace still being written, or one that lost its file
          noteIgnored('read a browser turn trace', error);
          return [];
        }
      });
  }
}

module.exports = { TurnTraces, FrameFiles, argsOf, GAP_MS, MAX_FRAMES, MAX_ACTIONS, KEEP, MAX_TRACE_BYTES, TOTAL_BYTES };
