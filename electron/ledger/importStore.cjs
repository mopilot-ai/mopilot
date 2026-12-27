// The imported usage's files (backfill.cjs): <dir>/imported/NN.json, the transcripts whose path hashes to piece NN with their
// requests, and manifest.json, which lists each piece's size and its transcripts' stamps, and whether the history is complete.
// The pieces keep any one read or write small. A piece or manifest that cannot be read is put aside under
// <dir>/imported.unreadable-*, never written over; one a newer MoPilot wrote is left where it is. The single file <dir>/imported.json
// of a MoPilot that keeps no pieces (versions 1 and 2) is moved into the pieces whenever it is there (and read beside them while
// that cannot be written, importIndex.cjs): that MoPilot never looks
// into the folder, so it shows no imported usage until its own import, which is merged in here the next time.
const { fs } = require('../platform/ports/fs.cjs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { createHash, randomUUID } = require('node:crypto');

const LEGACY = 'imported.json';
const FOLDER = 'imported';
const MANIFEST = 'manifest.json';
const PIECES = 64;
const PIECE_RE = /^[0-9a-f]{2}\.json$/;
const ASIDE_RE = /^imported\.unreadable-(\d{4}-\d{2}-\d{2})T[\w.-]+\.json$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const VERSION = 3;

/** An import store that exists but cannot be read. `content`: it was read and is not one this version can read, so it is put aside. */
class ImportUnreadable extends Error {
  /** @param {string} reason @param {boolean} content */
  constructor(reason, content) {
    super(`The imported usage cannot be read: ${reason}`);
    this.code = 'IMPORT_UNREADABLE';
    this.content = content;
  }
}

/**
 * @typedef {[id: string, session: string, t: string, model: string | null, i: number, o: number, cr: number, cw: number]} Request
 * @typedef {{ end: number, ino: number, edges: string }} ReadTo how far a transcript was read (transcriptRead.cjs)
 * @typedef {{ stamp: string, requests: Request[], harness?: 'codex', at?: ReadTo }} ImportedFile a file's requests; Claude
 *   Code's says no harness
 * @typedef {Record<string, ImportedFile>} Imported file path → its requests
 * @typedef {{ size: number, stamps: Record<string, string> }} PieceInfo
 * @typedef {{ complete: boolean, pieces: Record<string, PieceInfo>, short?: string[] }} Manifest `short`: the folders an
 *   incomplete history has sessions left in
 */

/** @param {unknown} v @returns {v is Request} */
const isRequest = (v) =>
  Array.isArray(v) &&
  v.length === 8 &&
  typeof v[0] === 'string' &&
  typeof v[1] === 'string' &&
  typeof v[2] === 'string' &&
  ISO_RE.test(v[2]) &&
  (v[3] === null || typeof v[3] === 'string') &&
  v.slice(4).every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);

const isObject = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The piece a transcript's requests are kept in. @param {string} file */
const pieceOf = (file) => `${(createHash('sha1').update(file).digest()[0] % PIECES).toString(16).padStart(2, '0')}.json`;

/** A stored file's modification time, from its stamp (size:mtime). @param {string} stamp */
const changedAt = (stamp) => Number(stamp.slice(stamp.indexOf(':') + 1));

/** Whether one read of a transcript is later than another. @param {ImportedFile} a @param {ImportedFile} b */
const newer = (a, b) => changedAt(a.stamp) > changedAt(b.stamp);

/** The files of a stored object, checked. @param {any} files @param {boolean} codexAllowed @returns {Imported} */
function checkedFiles(files, codexAllowed) {
  if (!isObject(files)) throw new ImportUnreadable('unknown format', true);
  /** @type {Imported} */
  const out = Object.create(null);
  for (const [file, e] of Object.entries(/** @type {Record<string, any>} */ (files))) {
    if (!e || typeof e.stamp !== 'string' || !Array.isArray(e.requests) || !e.requests.every(isRequest))
      throw new ImportUnreadable('a transcript', true);
    const codex = codexAllowed && e.harness === 'codex';
    if (e.harness !== undefined && !codex) throw new ImportUnreadable('a harness', true);
    const at = e.at;
    out[file] = {
      stamp: e.stamp,
      requests: e.requests,
      ...(codex ? { harness: /** @type {const} */ ('codex') } : {}),
      // a place that is not whole is none: the transcript is read from its start
      ...(at && Number.isSafeInteger(at.end) && at.end >= 0 && typeof at.ino === 'number' && typeof at.edges === 'string'
        ? { at: { end: at.end, ino: at.ino, edges: at.edges } }
        : {}),
    };
  }
  return out;
}

class ImportStore {
  /**
   * @param {object} o
   * @param {() => string} o.dir the ledger's folder
   * @param {Pick<typeof fs.promises, 'readFile' | 'readdir' | 'stat'>} o.fsp
   * @param {(file: string, text: string) => Promise<void>} o.write
   * @param {(from: string, to: string) => Promise<void>} o.rename
   * @param {() => Promise<void>} o.pause
   */
  constructor(o) {
    this.o = o;
    /** counts this run's changes, for a reader that keeps what it read */
    this.changes = 0;
    /** pieces a reader found unreadable, which the next import puts aside @type {Set<string>} */
    this.bad = new Set();
    /** one change of the files at a time @type {Promise<unknown>} */
    this.chain = Promise.resolve();
  }

  get legacy() {
    return path.join(this.o.dir(), LEGACY);
  }

  /** @param {string} name a piece's or the manifest's */
  path(name) {
    return path.join(this.o.dir(), FOLDER, name);
  }

  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  serial(fn) {
    const next = this.chain.then(fn);
    // a change that fails does not stop the next one
    this.chain = next.catch((error) => noteIgnored('change the imported usage', error));
    return next;
  }

  /** @param {string} file @returns {Promise<{ size: number, mtimeMs: number } | null>} null when there is none */
  async stat(file) {
    try {
      return await this.o.fsp.stat(file);
    } catch (error) {
      const code = /** @type {any} */ (error)?.code;
      if (code === 'ENOENT') return null;
      throw new ImportUnreadable(String(code ?? error), false);
    }
  }

  /** A file's JSON, or undefined when there is none. @param {string} file @returns {Promise<any>} */
  async json(file) {
    let text;
    try {
      text = await this.o.fsp.readFile(file, 'utf8');
    } catch (error) {
      const code = /** @type {any} */ (error)?.code;
      if (code === 'ENOENT') return;
      throw new ImportUnreadable(String(code ?? error), false);
    }
    let v;
    try {
      v = JSON.parse(String(text));
    } catch {
      throw new ImportUnreadable('it is not JSON', true);
    }
    return v ?? null;
  }

  /** A file of the pieces' folder, of this version. @param {string} name @returns {Promise<any>} */
  async own(name) {
    const v = await this.json(this.path(name));
    if (v === undefined) return;
    if (v?.v > VERSION) throw new ImportUnreadable('a newer MoPilot wrote it', false);
    if (v?.v !== VERSION) throw new ImportUnreadable('unknown format', true);
    return v;
  }

  /** Changes whenever what is stored does. */
  async stamp() {
    const of = async (/** @type {string} */ file) => {
      const s = await this.stat(file);
      return s ? `${s.size}:${s.mtimeMs}` : 'none';
    };
    return `${this.changes}|${await of(this.path(MANIFEST))}`;
  }

  /** @returns {Promise<Manifest>} an empty, complete one before the first import */
  async manifest() {
    const v = await this.own(MANIFEST);
    if (v === undefined) return { complete: true, pieces: Object.create(null) };
    if (typeof v.complete !== 'boolean' || !isObject(v.pieces)) throw new ImportUnreadable('unknown format', true);
    for (const p of Object.values(/** @type {Record<string, any>} */ (v.pieces)))
      if (!p || typeof p.size !== 'number' || !isObject(p.stamps)) throw new ImportUnreadable('unknown format', true);
    const short = Array.isArray(v.short) ? v.short.filter((/** @type {unknown} */ r) => typeof r === 'string') : [];
    return { complete: v.complete, pieces: Object.assign(Object.create(null), v.pieces), ...(short.length ? { short } : {}) };
  }

  /** The pieces there are: those the manifest lists and those in the folder. @param {Manifest} manifest */
  async names(manifest) {
    const listed = await this.o.fsp.readdir(path.join(this.o.dir(), FOLDER)).catch((error) => {
      if (/** @type {any} */ (error)?.code === 'ENOENT') return [];
      throw error;
    });
    return [...new Set([...Object.keys(manifest.pieces), ...listed.map(String).filter((n) => PIECE_RE.test(n))])].sort();
  }

  /** One piece's files; a piece the manifest lists and the folder lacks is unreadable too. @param {string} name */
  async piece(name) {
    const v = await this.own(name);
    if (v === undefined) throw new ImportUnreadable('a part of it is missing', true);
    return checkedFiles(v.files, true);
  }

  /** The name a store that cannot be read is put aside under, which says when. */
  asideName() {
    const at = new Date().toISOString().replace(/:/g, '-');
    return path.join(this.o.dir(), `imported.unreadable-${at}-${randomUUID().slice(0, 8)}.json`);
  }

  /** Puts a file aside whole, never written over; one that is missing leaves an empty mark, so it is still said. @param {string} file */
  async putAside(file) {
    const to = this.asideName();
    await this.o.rename(file, to).catch(async (error) => {
      if (/** @type {any} */ (error)?.code !== 'ENOENT') throw error;
      await this.o.write(to, '');
    });
    this.changes++;
  }

  /**
   * The day the latest store was set aside as unreadable, or null when none was: a transcript Claude Code deleted before then is
   * missing from the days up to it (the import that set it aside read every transcript still there again).
   * @returns {Promise<string | null>}
   */
  async setAside() {
    const names = await this.o.fsp.readdir(this.o.dir()).catch((error) => {
      if (/** @type {any} */ (error)?.code === 'ENOENT') return [];
      throw error;
    });
    const days = names.flatMap((n) => ASIDE_RE.exec(String(n))?.slice(1, 2) ?? []).sort();
    return days.at(-1) ?? null;
  }

  /**
   * Writes pieces, one at a time with other work between them, then the manifest that lists them.
   * @param {Map<string, Imported>} pieces the changed ones @param {Manifest} manifest updated in place
   */
  async save(pieces, manifest) {
    await fs.promises.mkdir(path.join(this.o.dir(), FOLDER), { recursive: true, mode: 0o700 });
    this.changes++;
    for (const [name, files] of pieces) {
      const text = `${JSON.stringify({ v: VERSION, files })}\n`;
      await this.o.write(this.path(name), text);
      this.bad.delete(name);
      manifest.pieces[name] = info(files, Buffer.byteLength(text));
      await this.o.pause();
    }
    await this.o.write(this.path(MANIFEST), `${JSON.stringify({ v: VERSION, ...manifest })}\n`);
    this.changes++;
  }

  /** The single-file store's transcripts, or undefined when there is none. @returns {Promise<Imported | undefined>} */
  async single() {
    const v = await this.json(this.legacy);
    if (v === undefined) return;
    // version 1 held Claude Code's transcripts only
    if (v?.v !== 1 && v?.v !== 2) throw new ImportUnreadable('unknown format', true);
    return checkedFiles(v.files, v.v === 2);
  }

  /**
   * Puts aside a part or the manifest that was read and cannot be understood; any other failure is thrown on.
   * @param {string} name @param {unknown} error
   */
  async drop(name, error) {
    if (!(error instanceof ImportUnreadable) || !error.content) throw error;
    await this.putAside(this.path(name));
  }

  /**
   * Moves a single-file store into the pieces, the later read of a transcript winning, and puts the file aside once every
   * piece is written.
   * @param {boolean} [repair] an import's move: a part or manifest that cannot be read is put aside and the move goes on, the
   *   history no longer whole until the transcripts are read again
   * @throws {ImportUnreadable} the single file cannot be read, or without `repair` the manifest or a part; nothing is moved
   */
  async migrate(repair) {
    return this.serial(async () => {
      if (!(await this.stat(this.legacy))) return;
      const files = await this.single();
      if (!files) return;
      /** @type {Manifest} */
      const manifest = await this.manifest().catch(async (error) => {
        if (!repair) throw error;
        await this.drop(MANIFEST, error);
        return { complete: false, pieces: Object.create(null) };
      });
      const there = new Set(await this.names(manifest));
      /** @type {Map<string, Imported>} */
      const pieces = new Map();
      for (const [file, entry] of Object.entries(files)) {
        const name = pieceOf(file);
        let piece = pieces.get(name);
        if (!piece) {
          /** @type {Imported} */
          const read = there.has(name)
            ? await this.piece(name).catch(async (error) => {
                if (!repair) throw error;
                await this.drop(name, error);
                delete manifest.pieces[name];
                manifest.complete = false;
                return Object.create(null);
              })
            : Object.create(null);
          piece = read;
          pieces.set(name, read);
          await this.o.pause();
        }
        const had = piece[file];
        if (!had || newer(entry, had)) piece[file] = entry;
      }
      await this.save(pieces, manifest);
      await this.o.rename(this.legacy, path.join(this.o.dir(), `imported.before-pieces-${randomUUID()}.json`));
    });
  }
}

/** What the manifest says of a piece. @param {Imported} files @param {number} size @returns {PieceInfo} */
function info(files, size) {
  return { size, stamps: Object.fromEntries(Object.entries(files).map(([file, e]) => [file, e.stamp])) };
}

module.exports = { ImportStore, ImportUnreadable, isRequest, pieceOf, info, newer, MANIFEST };
