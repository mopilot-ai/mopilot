// Terminal chats on disk (docs/terminal-chats.md): one folder per terminal segment under <userData>/terminal-chats, named
// by its key, holding its record (what it runs, where, the agent's own session), its scrollback (capped) and the events
// file its hooks append to. A record that can't be read is left where it is and listed as nothing, never rewritten.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { writeAtomic, writeAtomicAsync } = require('../../platform/fsutil.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { launchOf, parseTerminalKey } = require('../../../shared/terminalAgents.mjs');

/** The most scrollback kept per terminal, in characters: what a restored chat shows. Older output drops off the front. */
const SCROLLBACK_MAX = 512 * 1024;

/**
 * The end of `text` within `max` characters, cut at a line start so a replay begins with a whole line (an escape sequence
 * cut in two would draw garbage); a text with no line break in that end keeps its last `max` characters.
 * @param {string} text @param {number} [max]
 */
function capScrollback(text, max = SCROLLBACK_MAX) {
  if (text.length <= max) return text;
  const tail = text.slice(-max);
  const nl = tail.indexOf('\n');
  return nl >= 0 && nl < tail.length - 1 ? tail.slice(nl + 1) : tail;
}

/**
 * @typedef {{ key: string, chatId: string, launch: import('../../../shared/terminalAgents.d.mts').TerminalLaunch, cwd: string,
 *   title: string | null, session: string | null, createdAt: number, updatedAt: number,
 *   lastExit: { code: number | null, at: number } | null }} TerminalRecord
 */

/**
 * A record read back, or null when it is not one (a key of another spelling, a launch that is not one, no folder).
 * @param {unknown} raw @param {string} key the folder's own key, which the record must name
 * @returns {TerminalRecord | null}
 */
function recordOf(raw, key) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, any>} */ (raw);
  const launch = launchOf(r.launch);
  if (r.key !== key || !parseTerminalKey(key) || !launch || typeof r.cwd !== 'string' || !r.cwd) return null;
  const time = (/** @type {unknown} */ v) => (Number.isFinite(v) ? /** @type {number} */ (v) : 0);
  const exit = r.lastExit && typeof r.lastExit === 'object' ? r.lastExit : null;
  return {
    key,
    chatId: typeof r.chatId === 'string' && r.chatId ? r.chatId : key,
    launch,
    cwd: r.cwd,
    title: typeof r.title === 'string' && r.title ? r.title : null,
    session: typeof r.session === 'string' && r.session ? r.session : null,
    createdAt: time(r.createdAt),
    updatedAt: time(r.updatedAt),
    lastExit: exit ? { code: Number.isInteger(exit.code) ? exit.code : null, at: time(exit.at) } : null,
  };
}

class TerminalStore {
  /** @param {string} dir <userData>/terminal-chats */
  constructor(dir) {
    this.dir = dir;
  }
  /** @param {string} key */
  folder(key) {
    return path.join(this.dir, encodeURIComponent(key));
  }
  /** @param {string} key */
  eventsFile(key) {
    return path.join(this.folder(key), 'events.jsonl');
  }
  /** @param {string} key @returns {TerminalRecord | null} */
  read(key) {
    try {
      return recordOf(JSON.parse(fs.readFileSync(path.join(this.folder(key), 'record.json'), 'utf8')), key);
    } catch (error) {
      noteIgnored('read a terminal chat record', error, ['ENOENT']);
      return null;
    }
  }
  /** Every record that reads as one; a folder that doesn't is skipped and kept. @returns {TerminalRecord[]} */
  list() {
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch (error) {
      noteIgnored('list the terminal chats', error, ['ENOENT']);
      return [];
    }
    const out = [];
    for (const name of names) {
      let key;
      try {
        key = decodeURIComponent(name);
      } catch {
        continue;
      }
      const rec = this.read(key);
      if (rec) out.push(rec);
    }
    return out;
  }
  /** Save a record; throws when it can't, so the caller says so. @param {TerminalRecord} rec */
  write(rec) {
    fs.mkdirSync(this.folder(rec.key), { recursive: true, mode: 0o700 });
    writeAtomic(path.join(this.folder(rec.key), 'record.json'), JSON.stringify(rec), undefined, 0o600);
  }
  /** @param {string} key */
  readScrollback(key) {
    try {
      return capScrollback(fs.readFileSync(path.join(this.folder(key), 'scrollback.log'), 'utf8'));
    } catch (error) {
      noteIgnored("read a terminal chat's scrollback", error, ['ENOENT']);
      return '';
    }
  }
  /**
   * Save the scrollback (the caller caps it); a failure is noted and the next save tries again. `current` is asked again
   * before the file lands, so a terminal removed meanwhile (its chat deleted) gets no folder back.
   * @param {string} key @param {string} text @param {() => boolean} [current]
   */
  async writeScrollback(key, text, current = () => true) {
    try {
      if (!fs.existsSync(this.folder(key))) return false;
      // what an agent printed can hold secrets: the user's alone
      const folder = this.folder(key);
      const saved = await writeAtomicAsync(path.join(folder, 'scrollback.log'), text, () => current() && fs.existsSync(folder), 0o600);
      // the write made the folder again for a terminal removed meanwhile: it goes again
      if (!saved && !fs.existsSync(path.join(folder, 'record.json'))) this.remove(key);
      return saved;
    } catch (error) {
      noteIgnored("save a terminal chat's scrollback", error);
      return false;
    }
  }
  /** Save the scrollback now (the app is quitting: no later tick runs); a failure is noted. @param {string} key @param {string} text */
  writeScrollbackSync(key, text) {
    try {
      if (fs.existsSync(this.folder(key))) writeAtomic(path.join(this.folder(key), 'scrollback.log'), text, undefined, 0o600);
    } catch (error) {
      noteIgnored("save a terminal chat's scrollback at quit", error);
    }
  }
  /** Start the events file empty for a new process: what an earlier one reported is not this one's. @param {string} key */
  resetEvents(key) {
    fs.mkdirSync(this.folder(key), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.eventsFile(key), '', { mode: 0o600 });
  }
  /**
   * The whole lines the events file holds from `offset` on, and where the next read starts: a line still being written
   * (and so a character cut in two) waits for its newline. Nothing when the file is gone or shorter (started again).
   * @param {string} key @param {number} offset
   */
  readEventsFrom(key, offset) {
    try {
      const size = fs.statSync(this.eventsFile(key)).size;
      if (size <= offset) return { text: '', end: size < offset ? 0 : offset };
      const fd = fs.openSync(this.eventsFile(key), 'r');
      try {
        const buf = Buffer.alloc(size - offset);
        const n = fs.readSync(fd, buf, 0, buf.length, offset);
        const whole = buf.subarray(0, n).lastIndexOf(0x0a) + 1;
        return { text: buf.subarray(0, whole).toString('utf8'), end: offset + whole };
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      noteIgnored("read a terminal chat's hook events", error, ['ENOENT']);
      return { text: '', end: offset };
    }
  }
  /** Forget a terminal for good (its chat was deleted). @param {string} key */
  remove(key) {
    fs.rmSync(this.folder(key), { recursive: true, force: true });
  }
}

module.exports = { TerminalStore, capScrollback, recordOf, SCROLLBACK_MAX };
