// The terminal panel's tabs, split layouts and scrollback kept in userData/terminal-restore.json (0600, capped), so a window
// gets them back after a reload or an app restart. A pty cannot outlive the app: what comes back is a fresh shell per pane
// in the same folder, under the old text; no command is ever run again. Each window saves its own record; a record from an
// earlier run, or from a window closed since, is handed to one window only.
const fs = require('node:fs');
const os = require('node:os');
const { writeAtomic } = require('./fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** Text kept per pane, in characters (the renderer keeps at most its last 1000 lines too). */
const PANE_TEXT = 64 * 1024;
/** The whole file: the oldest records lose their scrollback first, then whole records go, until it fits. */
const FILE_BYTES = 2 * 1024 * 1024;
const MAX_TABS = 20;
const MAX_PANES = 16;
const MAX_DEPTH = 8;
const MAX_TEXT = 4096;
/** Records kept: one per window that had terminals open; the oldest go first. */
const MAX_RECORDS = 8;
/** A record from an earlier run nobody took back within this long is dropped. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const WRITE_DELAY_MS = 2000;

/** No escape sequence or control character (a hand-edited file, or a folder named with one, must not drive the terminal). */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u0080-\u009f]/g;
/** A single-line string (a folder, a title, an id) without control characters, or null. */
// eslint-disable-next-line no-control-regex
const str = (v, max = MAX_TEXT) => (typeof v === 'string' && v && !/[\u0000-\u001f\u007f\u0080-\u009f]/.test(v) ? v.slice(0, max) : null);
/** Saved text as plain lines (newlines and tabs kept). */
const plainText = (v) => (typeof v === 'string' ? v.replace(CONTROL, '').slice(-PANE_TEXT) : '');

/** A saved split layout, bounded and with each pane id once; null for anything else. */
function layoutOf(raw, seen, depth = 0) {
  if (!raw || typeof raw !== 'object' || depth > MAX_DEPTH) return null;
  if (typeof raw.pane === 'string') {
    const pane = str(raw.pane, 200);
    if (!pane || seen.has(pane) || seen.size >= MAX_PANES) return null;
    seen.add(pane);
    return { pane };
  }
  if (raw.dir !== 'row' && raw.dir !== 'column') return null;
  const a = layoutOf(raw.a, seen, depth + 1);
  const b = a && layoutOf(raw.b, seen, depth + 1);
  const ratio = Number.isFinite(raw.ratio) ? Math.min(0.9, Math.max(0.1, raw.ratio)) : 0.5;
  return a && b ? { dir: raw.dir, a, b, ratio } : null;
}

/** One tab as it may be stored: a folder, a title, a layout and each of its panes' text; null for anything else. */
function tabOf(raw) {
  const id = str(raw?.id, 200);
  const cwd = str(raw?.cwd);
  if (!id || !cwd) return null;
  const seen = new Set();
  const layout = layoutOf(raw.layout ?? { pane: id }, seen);
  if (!layout) return null;
  /** @type {Record<string, string>} */
  const scrollback = {};
  for (const pane of seen) {
    const text = plainText(raw.scrollback?.[pane]);
    if (text) scrollback[pane] = text;
  }
  const focused = typeof raw.focused === 'string' && seen.has(raw.focused) ? raw.focused : [...seen][0];
  return { id, cwd, title: plainText(raw.title).replace(/\s+/g, ' ').slice(0, 200), layout, focused, scrollback };
}

/** A window's record as it may be stored: its tabs (at most MAX_TABS) and the one in front. */
function recordOf(raw, savedAt) {
  const tabs = (Array.isArray(raw?.tabs) ? raw.tabs : []).slice(0, MAX_TABS).map(tabOf).filter(Boolean);
  const active = tabs.some((t) => t.id === raw?.active) ? raw.active : (tabs[0]?.id ?? null);
  return { savedAt, active, tabs };
}

/**
 * @param {object} o
 * @param {string} o.file userData/terminal-restore.json
 * @param [o.fsm] node:fs
 * @param [o.now] () => number
 * @param [o.home] the folder a pane whose folder is gone starts in
 * @param [o.schedule] (fn, ms) => cancel: the delayed disk write
 */
function createTerminalRestore({
  file,
  fsm = fs,
  now = Date.now,
  home = os.homedir(),
  schedule = (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return () => clearTimeout(t);
  },
}) {
  /** this run's records, `<surface>\0<window>` -> record */
  const current = new Map();
  /** @type {any[] | null} records an earlier run left, not taken back yet, oldest first */
  let earlier = null;
  /** @type {(() => void) | null} */
  let cancel = null;
  const isDir = (p) => fsm.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;

  /** @returns {any[]} */
  const load = () => {
    if (earlier) return earlier;
    /** @type {any[]} */
    const list = [];
    earlier = list;
    let rows = [];
    try {
      rows = JSON.parse(fsm.readFileSync(file, 'utf8'))?.records ?? [];
    } catch (error) {
      noteIgnored('read the saved terminals', error, ['ENOENT']);
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      const savedAt = Number(row?.savedAt);
      if (typeof row?.surface !== 'string' || !(now() - savedAt < KEEP_MS)) continue;
      list.push({ surface: row.surface, ...recordOf(row, savedAt) });
    }
    list.sort((x, y) => x.savedAt - y.savedAt);
    return list;
  };

  /** Everything to write, under FILE_BYTES: the oldest records' text goes first, then the oldest records. */
  const contents = () => {
    const rows = [...load(), ...[...current.entries()].map(([key, r]) => ({ surface: key.split('\0')[0], ...r }))]
      .filter((r) => r.tabs.length)
      .sort((x, y) => x.savedAt - y.savedAt)
      .map((r) => ({ ...r, tabs: r.tabs.map((t) => ({ ...t })) }));
    rows.splice(0, Math.max(0, rows.length - MAX_RECORDS));
    let text = JSON.stringify({ version: 1, records: rows });
    const big = () => Buffer.byteLength(text) > FILE_BYTES;
    for (let i = 0; i < rows.length && big(); i++) {
      for (const t of rows[i].tabs) t.scrollback = {};
      text = JSON.stringify({ version: 1, records: rows });
    }
    while (rows.length && big()) {
      rows.shift();
      text = JSON.stringify({ version: 1, records: rows });
    }
    return text;
  };

  const flush = () => {
    cancel?.();
    cancel = null;
    try {
      writeAtomic(file, contents(), fsm, 0o600);
    } catch (error) {
      noteIgnored('save the terminals for the next start', error);
    }
  };
  const later = () => {
    if (!cancel) cancel = schedule(flush, WRITE_DELAY_MS);
  };

  return {
    /** The window's own record for `surface` (after a reload), else the newest one an earlier run left; each is given out once. */
    take(surface, owner) {
      const key = `${surface}\0${owner}`;
      let record = current.get(key);
      if (record) current.delete(key);
      else {
        const list = load();
        const at = list.findLastIndex((r) => r.surface === surface);
        if (at < 0) return null;
        [record] = list.splice(at, 1);
        later();
      }
      if (!record.tabs.length) return null;
      // a folder deleted since: the shell starts in the home folder, and the panel says so
      const tabs = record.tabs.map((t) => (isDir(t.cwd) ? t : { ...t, missing: t.cwd, cwd: home }));
      return { active: record.active, tabs };
    },
    /** The window's tabs for `surface` now; written to disk shortly after. */
    save(surface, owner, raw) {
      current.set(`${surface}\0${owner}`, recordOf(raw, now()));
      later();
    },
    /**
     * A window closed (or the app quitting): its records become ones a later window takes back, in this run or the next,
     * as a record an earlier run left is. Closing the last window is how Windows and Linux quit.
     */
    release(owner) {
      for (const [key, record] of [...current.entries()])
        if (key.endsWith(`\0${owner}`)) {
          current.delete(key);
          if (record.tabs.length) load().push({ surface: key.split('\0')[0], ...record });
        }
      later();
    },
    flush,
    /** Bytes of the lines kept for stopped terminals: earlier runs' and closed windows'. A window that is open keeps its own. */
    stoppedBytes: () =>
      load()
        .flatMap((r) => r.tabs.flatMap((t) => Object.values(t.scrollback)))
        .reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    /** Those lines go, at once; their tabs still come back, in the same folders. */
    clearStopped() {
      for (const r of load()) for (const t of r.tabs) t.scrollback = {};
      flush();
    },
  };
}

/** platform:terminals:* IPC, owned by the sending window; a window that goes releases its records (store.release). */
function register(ipcMain, store) {
  const watched = new Set();
  const ownerOf = (sender) => {
    const owner = `wc${sender.id}`;
    if (!watched.has(owner)) {
      watched.add(owner);
      sender.once('destroyed', () => {
        watched.delete(owner);
        store.release(owner);
      });
    }
    return owner;
  };
  ipcMain.handle('platform:terminals:take', (e, surface) => (typeof surface === 'string' ? store.take(surface, ownerOf(e.sender)) : null));
  ipcMain.handle('platform:terminals:stoppedBytes', () => store.stoppedBytes());
  ipcMain.handle('platform:terminals:clearStopped', () => store.clearStopped());
  ipcMain.on('platform:terminals:save', (e, surface, record) => {
    if (typeof surface === 'string') store.save(surface, ownerOf(e.sender), record);
  });
}

module.exports = { createTerminalRestore, register, PANE_TEXT, FILE_BYTES, MAX_TABS, MAX_RECORDS, KEEP_MS };
