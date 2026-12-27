// Usage of Claude Code and Codex sessions that ran outside MoPilot (the terminal, another app), read from the harnesses' own files
// (Claude Code's transcripts, <CLAUDE_CONFIG_DIR or ~/.claude>/projects/**/*.jsonl, and Codex's rollouts, rollout-*.jsonl[.zst] in the
// folders harness/codexRollout.cjs names for a CODEX_HOME; MoPilot's own sessions' included) into the request ledger's import store
// (importStore.cjs): per file, its harness, size and modification time and its requests (id, session, time, model, token counts;
// never a prompt, reply or tool content), so a file that grew is read again and one that was deleted keeps its history. What counts
// is decided each time it is read (importIndex.cjs).
const { fs } = require('../platform/ports/fs.cjs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { writeDurable } = require('./rollup.cjs');
const { ImportProgress } = require('./importProgress.cjs');
const { whenAppLeaves } = require('../platform/winbin.cjs');
const { ImportStore, ImportUnreadable, pieceOf, info, MANIFEST } = require('./importStore.cjs');
const { ImportIndex, liveSpans, addSpans, spanKey, recorded } = require('./importIndex.cjs');
const { claudeRequests, codexRequests, fileLines, edgesOf } = require('./transcriptRead.cjs');

/** How often what an import has finished is saved, so a quit or a stop loses no more than this. */
const SAVE_MS = 30_000;
/** A Codex rollout's name (rollout-<time>-<thread>.jsonl, or .jsonl.zst once Codex compressed it). */
const ROLLOUT_RE = /^rollout-.+\.jsonl(\.zst)?$/;
/** What each source's files are, for a note when one cannot be read. */
const NAMES = { claude: 'Claude Code transcript', codex: 'Codex rollout' };

/**
 * @typedef {import('./importStore.cjs').Request} Request
 * @typedef {import('./importStore.cjs').Imported} Imported
 * @typedef {import('./importStore.cjs').Manifest} Manifest
 * @typedef {import('./importIndex.cjs').Source} Source
 * @typedef {{ files: number, read: number, failed: number }} Found files seen, those read because they were new or changed, and those
 *   that could not be read (they keep what an earlier import found)
 * @typedef {{ file: string, root: string, harness: Source, name: string, stamp: string, size: number, ino: number, at: number }}
 *   Changed a transcript to read, under the folder `root`
 */

class LedgerImport {
  /**
   * @param {object} o
   * @param {() => string} o.dir the ledger's folder
   * @param {(ms: number) => string} o.dayOf the local day stem of a time (store.cjs dayOf)
   * @param {Pick<typeof fs.promises, 'readFile' | 'readdir' | 'stat'>} [o.fsp]
   * @param {(file: string, how?: Parameters<typeof fileLines>[2]) => AsyncIterable<string> | Iterable<string>} [o.lines] a transcript's lines
   * @param {(file: string) => Promise<Request[]>} [o.rollout] a Codex rollout's requests
   * @param {(file: string, text: string) => Promise<void>} [o.write]
   * @param {() => Promise<void>} [o.pause] lets other work run between transcripts
   * @param {() => number} [o.now]
   */
  constructor(o) {
    this.fsp = o.fsp ?? fs.promises;
    this.lines = o.lines ?? ((file, how) => fileLines(file, undefined, how));
    this.rollout = o.rollout ?? codexRequests;
    this.write = o.write ?? writeDurable;
    this.pause = o.pause ?? (() => new Promise((r) => setImmediate(r)));
    /** @type {(from: string, to: string) => Promise<void>} */
    this.rename = (from, to) => fs.promises.rename(from, to);
    this.now = o.now ?? Date.now;
    /** @type {Promise<any> | null} one import at a time; a second ask joins the one running */
    this.running = null;
    /** stops the one running; its reason is the signal's @type {AbortController | null} */
    this.abort = null;
    this.progress = new ImportProgress();
    this.store = new ImportStore({
      dir: o.dir,
      fsp: this.fsp,
      write: (file, text) => this.write(file, text),
      rename: (from, to) => this.rename(from, to),
      pause: () => this.pause(),
    });
    this.index = new ImportIndex({ store: this.store, dayOf: o.dayOf, pause: () => this.pause() });
  }

  /** The imported requests by local day. @returns {Promise<{ days: Map<string, any>, complete: boolean }>} @throws {ImportUnreadable} */
  union() {
    return this.index.read();
  }

  /** @param {{ from: string, to: string, oldest: string }} range @param {import('./importIndex.cjs').LiveIndex} live */
  rows(range, live) {
    return this.index.rows(range, live);
  }

  setAside() {
    return this.store.setAside();
  }

  /**
   * Reads every Claude Code transcript under `roots.claude` and every Codex rollout under `roots.codex` (a CODEX_HOME's rollout folders) that is new or
   * changed since the last import and saves its requests, the newest first, what is finished every half minute. One import runs at
   * a time: a second ask joins the one running, or starts after one that was stopped. It stops at `stop`, at quit, and when
   * `enabled` says no (the Privacy switch turned off meanwhile), after which nothing more is written.
   * @param {{ claude: string, codex: string[] }} roots @param {() => boolean} enabled
   * @returns {Promise<{ claude: Found, codex: Found, stopped?: true } | { refused: 'off' }>}
   */
  importOutside(roots, enabled) {
    if (this.running && !this.abort?.signal.aborted) return this.running;
    const before = this.running;
    const abort = new AbortController();
    this.abort = abort;
    const start = async () => {
      await before?.catch(() => null);
      return this.tracked(roots, enabled, abort);
    };
    const running = start().finally(() => {
      if (this.running === running) this.running = null;
    });
    this.running = running;
    return running;
  }

  /** Stops the import that is running: by the person ('stop', what was finished is kept), at quit, or with the log off. @param {'stop' | 'quit' | 'off'} reason */
  stop(reason) {
    this.abort?.abort(reason);
  }

  /** How far the running import is, or how the last one ended. */
  status() {
    return this.progress.status();
  }

  /** @param {((status: import('./importProgress.cjs').ImportStatus) => void) | undefined} tell called at most once a second */
  set onProgress(tell) {
    this.progress.tell = tell;
  }

  /** @param {{ claude: string, codex: string[] }} roots @param {() => boolean} enabled @param {AbortController} abort */
  tracked(roots, enabled, abort) {
    const forget = whenAppLeaves(() => abort.abort('quit'));
    this.progress.start();
    return this.run(roots, enabled, abort)
      .then(
        (result) => {
          this.progress.end({ result });
          return result;
        },
        (error) => {
          this.progress.end({ failed: true });
          throw error;
        },
      )
      .finally(forget);
  }

  /**
   * The manifest and the pieces an import has loaded. A single file, manifest or piece this version cannot read is set aside, and
   * one of the last two leaves the history not whole until its transcripts are read again (`dropped`: those pieces).
   */
  async open() {
    try {
      await this.store.migrate(true);
    } catch (error) {
      // what a repairing move still cannot understand is the single file itself
      if (!(error instanceof ImportUnreadable) || !error.content) throw error;
      await this.store.putAside(this.store.legacy);
    }
    let changed = false;
    /** @type {Manifest} */
    const manifest = await this.store.manifest().catch(async (error) => {
      await this.store.drop(MANIFEST, error);
      changed = true;
      return { complete: false, pieces: Object.create(null) };
    });
    /** @type {Set<string>} */
    const dropped = new Set();
    /** @type {Map<string, Imported>} */
    const pieces = new Map();
    /** the pieces to write @type {Set<string>} */
    const dirty = new Set();
    /** A piece's files, one that cannot be read set aside and empty. @param {string} name */
    const load = async (name) => {
      let files = pieces.get(name);
      if (files) return files;
      try {
        // a piece nothing lists and the folder lacks holds nothing yet
        const none = !manifest.pieces[name] && !(await this.store.stat(this.store.path(name)));
        files = none ? /** @type {Imported} */ (Object.create(null)) : await this.store.piece(name);
      } catch (error) {
        await this.store.drop(name, error);
        delete manifest.pieces[name];
        manifest.complete = false;
        changed = true;
        dropped.add(name);
        files = /** @type {Imported} */ (Object.create(null));
      }
      pieces.set(name, files);
      return files;
    };
    // a piece that is not the one the manifest lists, or that a reader could not read, is read now
    for (const name of await this.store.names(manifest)) {
      const size = (await this.store.stat(this.store.path(name)))?.size;
      if (size !== undefined && manifest.pieces[name]?.size === size && !this.store.bad.has(name)) continue;
      const files = await load(name);
      await this.pause();
      if (size === undefined) continue;
      this.store.bad.delete(name);
      if (await this.store.stat(this.store.path(name))) {
        manifest.pieces[name] = info(files, size);
        changed = true;
      }
    }
    const save = async () => {
      if (!dirty.size && !changed) return;
      const out = new Map([...dirty].map((name) => [name, /** @type {Imported} */ (pieces.get(name))]));
      await this.store.serial(() => this.store.save(out, manifest));
      dirty.clear();
      changed = false;
    };
    return { manifest, load, dirty, dropped, save, mark: () => (changed = true) };
  }

  /**
   * The files under `roots` whose stamp is not the manifest's (`list`, newest first), and every file seen. `refused` are the
   * folders something under could not be listed, `absent` those that are not there.
   * @param {{ claude: string, codex: string[] }} roots @param {Manifest} manifest @param {AbortSignal} signal
   */
  async changed(roots, manifest, signal) {
    const claude = await this.list([roots.claude], (name) => name.endsWith('.jsonl'), `${NAMES.claude}s`);
    const listed = new Set(claude.files.map((f) => f.file));
    const rollouts = await this.list(roots.codex, (name) => ROLLOUT_RE.test(name), `${NAMES.codex}s`);
    // a folder both roots reach is Claude Code's
    const codex = rollouts.files.filter((f) => !listed.has(f.file));
    const found = { claude: { files: claude.files.length, read: 0, failed: 0 }, codex: { files: codex.length, read: 0, failed: 0 } };
    /** @type {Changed[]} */
    const list = [];
    /** every file, as it would be read @type {Changed[]} */
    const seen = [];
    for (const [harness, files] of /** @type {const} */ ([
      ['claude', claude.files],
      ['codex', codex],
    ]))
      for (const { file, root } of files) {
        if (signal.aborted) break;
        let st;
        try {
          st = await this.fsp.stat(file);
        } catch (error) {
          // one gone since it was listed is no failure
          if (/** @type {any} */ (error)?.code !== 'ENOENT') found[harness].failed += 1;
          noteIgnored(`read a ${NAMES[harness]} to import its usage`, error, ['ENOENT']);
          continue;
        }
        const stamp = `${st.size}:${st.mtimeMs}`;
        const name = pieceOf(file);
        const change = { file, root, harness, name, stamp, size: st.size, ino: Number(st.ino), at: Number(st.mtimeMs) };
        seen.push(change);
        if (manifest.pieces[name]?.stamps[file] !== stamp) list.push(change);
      }
    list.sort((a, b) => b.at - a.at);
    const refused = [...claude.refused, ...rollouts.refused];
    return { found, list, seen, refused, absent: [...claude.absent, ...rollouts.absent] };
  }

  /**
   * A transcript's entry: a Claude Code transcript that was only appended to since its last read is read on from there, any
   * other whole. `how` reaches its lines.
   * @param {Changed} c @param {import('./importStore.cjs').ImportedFile | undefined} had @param {() => void} check
   * @returns {Promise<import('./importStore.cjs').ImportedFile>}
   */
  async entry({ file, harness, stamp, size, ino }, had, check) {
    if (harness === 'codex') return { stamp, requests: await this.rollout(file), harness };
    const at = had?.at;
    const grown = at && at.ino === ino && size > Number(had.stamp.split(':')[0]) && (await edgesOf(file, at.end)) === at.edges;
    const mark = { end: -1 };
    const lines = this.lines(file, { start: grown ? at.end : 0, mark, check });
    const requests = await claudeRequests(lines, grown ? had.requests : []);
    if (mark.end < 0) return { stamp, requests };
    return { stamp, requests, at: { end: mark.end, ino, edges: await edgesOf(file, mark.end) } };
  }

  /** @param {{ claude: string, codex: string[] }} roots @param {() => boolean} enabled @param {AbortController} abort */
  async run(roots, enabled, abort) {
    const { signal } = abort;
    const check = () => {
      if (!enabled()) abort.abort('off');
      signal.throwIfAborted();
    };
    const store = await this.open();
    const { manifest } = store;
    const { found, list, seen, refused, absent } = await this.changed(roots, manifest, signal);
    const total = found.claude.files + found.codex.files;
    this.progress.at(total - list.length, total);
    // said before the first read, so a history a quit or a crash cuts short is known not to be whole
    if (signal.reason !== 'quit' && enabled()) {
      const short = new Set(manifest.short);
      const known = short.size;
      for (const folder of [...list.map((c) => c.root), ...refused]) short.add(folder);
      if ((list.length || refused.length) && (manifest.complete || short.size > known)) {
        manifest.complete = false;
        manifest.short = [...short];
        store.mark();
      }
      // writes only when something here or in opening the store changed it
      await store.save();
    }
    let saved = this.now();
    let done = total - list.length;
    for (const change of list) {
      const { file, harness, name } = change;
      await this.pause();
      if (!enabled()) abort.abort('off');
      if (signal.aborted) break;
      const piece = await store.load(name);
      // a piece set aside just now lost its other transcripts too: they are read in this run
      if (store.dropped.delete(name)) {
        const again = seen.filter((c) => c.name === name && !list.includes(c));
        list.push(...again);
        done -= again.length;
      }
      try {
        piece[file] = await this.entry(change, piece[file], check);
        store.dirty.add(name);
        found[harness].read += 1;
      } catch (error) {
        if (signal.aborted) break;
        // a file that cannot be read (now, or whole) keeps what an earlier import found in it
        found[harness].failed += 1;
        noteIgnored(`read a ${NAMES[harness]} to import its usage`, error, ['ENOENT']);
      }
      this.progress.at(++done, total);
      if (this.now() - saved >= SAVE_MS && !signal.aborted && enabled()) {
        await store.save();
        saved = this.now();
      }
    }
    if (!enabled()) abort.abort('off');
    if (signal.reason === 'off') return { refused: /** @type {const} */ ('off') };
    if (signal.reason === 'quit') return { ...found, stopped: /** @type {const} */ (true) };
    // whole only when nothing was left out: no stop, no file or folder that could not be read, and no folder with sessions
    // left in it gone
    const whole =
      !signal.aborted && !found.claude.failed && !found.codex.failed && !refused.length && !manifest.short?.some((r) => absent.includes(r));
    if (manifest.complete !== whole) {
      manifest.complete = whole;
      store.mark();
    }
    if (whole) delete manifest.short;
    await store.save();
    return signal.aborted ? { ...found, stopped: /** @type {const} */ (true) } : found;
  }

  /**
   * Every file under `roots` whose name `match` takes, however deep (Claude Code sessions' subagents and workflows included), sorted,
   * each with the root it is under; none from a root that does not exist (`absent`). `refused`: the roots something under could
   * not be listed.
   * @param {string[]} roots @param {(name: string) => boolean} match @param {string} what what they are, for a folder that cannot be listed
   */
  async list(roots, match, what) {
    /** @type {{ file: string, root: string }[]} */
    const files = [];
    /** @type {Set<string>} */
    const refused = new Set();
    /** @type {string[]} */
    const absent = [];
    const walk = async (/** @type {string} */ dir, /** @type {string} */ root) => {
      let entries;
      try {
        entries = await this.fsp.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'ENOENT') refused.add(root);
        else if (dir === root) absent.push(root);
        noteIgnored(`list ${what} to import their usage`, error, ['ENOENT']);
        return;
      }
      // a symbolic link is neither a folder nor a file here, so a link that loops is never followed
      for (const e of entries) {
        const p = path.join(dir, String(e.name));
        if (e.isDirectory()) await walk(p, root);
        else if (e.isFile() && match(String(e.name))) files.push({ file: p, root });
      }
    };
    for (const root of roots) await walk(root, root);
    files.sort((a, b) => (a.file < b.file ? -1 : 1));
    return { files, refused: [...refused], absent };
  }
}

module.exports = {
  LedgerImport,
  ImportUnreadable,
  liveSpans,
  addSpans,
  spanKey,
  claudeRequests,
  codexRequests,
  recorded,
  fileLines,
};
