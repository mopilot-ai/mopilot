// Claude Code's own sessions on this machine, the ones a person started outside MoPilot, as the Host lists them (#5576, Phase 4): a stat-only scan of the transcripts folder, titles (the first user prompt, from the head of the transcript) read lazily for the sessions asked about, and which sessions run now from the CLI's session registry. This adapter owns the native ids and file layout; the Host's discoverer sees rows and a capability, never a path.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { projectsRoot, sharedRoot } = require('../../platform/claudeHome.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { headTitle } = require('./nativeTitle.cjs');
const { ownSessionIds } = require('./ownSessions.cjs');
const { transcriptLines } = require('./nativeLines.cjs');

/** A transcript is `<session uuid>.jsonl` in a project folder; any other name there (a subagent folder, a note) is not a session. */
const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;
/** Errors that mean "nothing there for this user": a folder another OS user owns, one that is gone. */
const NOTHING = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'];
/** A registry file is a few hundred bytes; one far larger is not one. */
const REGISTRY_MAX = 64 * 1024;
/** How many sessions one `titles` call finds names for, and how many it reads at once. */
const TITLES_MAX = 50;
const TITLES_AT_ONCE = 4;
/** How many sessions a partial scan may keep the files of, per session the list's window holds, beyond those it found: the index keeps at most a window's rows it did not reach, so this many is enough and the map never grows with every session ever made. */
const CARRIED_PER_ROW = 2;

/**
 * Which app a registry `entrypoint` stands for: Claude desktop, a terminal, or the Agent SDK (MoPilot among them); null for a value not known to this adapter.
 * @param {unknown} entrypoint
 * @returns {'desktop' | 'terminal' | 'sdk' | null}
 */
function appOfEntrypoint(entrypoint) {
  if (typeof entrypoint !== 'string') return null;
  if (entrypoint === 'claude-desktop') return 'desktop';
  if (entrypoint === 'cli') return 'terminal';
  return entrypoint.startsWith('sdk') ? 'sdk' : null;
}

/**
 * How Claude Code names a project folder for a working folder: every character that is not a letter or a digit becomes `-`.
 * @param {string} dir
 */
const encodeProject = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');

/** Most folders one project name may stand for (the encoding is ambiguous: `-` is a `/`, a `-`, a space, a dot...), and how many folder listings one scan may spend finding them. */
const CANDIDATES_MAX = 8;
const LISTINGS_MAX = 400;

/**
 * Where a project folder's name may lie below the folders the Host shares: each shared folder whose own name the project name starts with, and the rest of the name below it (empty: the shared folder itself). A name that starts with none of them cannot be inside one, and nothing is listed to find it.
 * @param {string} project @param {string[]} roots real paths
 * @returns {[string, string][]}
 */
function restsBelow(project, roots) {
  /** @type {[string, string][]} */
  const out = [];
  for (const r of roots) {
    // the system's root has no name of its own: everything below it starts with its separator's `-`
    const own = r === path.parse(r).root ? '' : encodeProject(r);
    if (own && project === own) out.push([r, '']);
    else if (project.startsWith(`${own}-`)) out.push([r, project.slice(own.length + 1)]);
  }
  return out;
}

/**
 * The folders a project folder's name can stand for, found on disk below the folders the Host shares: the name is a working folder with every character that is not a letter or a digit turned into `-`, so it is matched against the folders' own names level by level from each shared folder down (a folder listing is the only read: nothing of any conversation). Nothing above or beside a shared folder is listed, and a link is never followed. Only folders that exist are found: one that was deleted cannot be told from its name, so its sessions are not placed.
 * @param {string} project @param {(dir: string) => Promise<import('node:fs').Dirent[]>} listing
 * @param {string[]} [roots] real paths of the shared folders (default: the whole system, for a caller with no restriction)
 * @returns {Promise<string[]>}
 */
async function foldersOfProject(project, listing, roots = [path.parse(projectsRoot()).root]) {
  /** @type {Set<string>} */
  const found = new Set();
  /** @param {string} dir @param {string} rest */
  async function from(dir, rest) {
    for (const e of await listing(dir)) {
      if (found.size >= CANDIDATES_MAX) return;
      // a link (to a folder or not) is never followed
      if (!e.isDirectory()) continue;
      const enc = encodeProject(e.name);
      if (rest === enc) found.add(path.join(dir, e.name));
      else if (rest.startsWith(`${enc}-`)) await from(path.join(dir, e.name), rest.slice(enc.length + 1));
    }
  }
  for (const [r, rest] of restsBelow(project, roots)) {
    if (rest === '') found.add(r);
    else await from(r, rest);
  }
  return [...found];
}

/**
 * @typedef {{ id: string, createdAt: number, updatedAt: number, size: number, mayBeIn?: boolean, dir?: string, unplaced?: true, unreached?: true, file?: string }} Found a session by its transcript's file: nothing of its content. `mayBeIn` (only when the caller can say which folders are shared) says whether the working folder its project folder stands for, found on disk, is one the Host shares; `dir` is that folder.
 * @param {object} [o]
 * @param {(pid: number) => boolean} [o.alive] whether a process exists (default: a signal-0 probe, where "not permitted" still means it exists)
 * @param {(file: string) => Promise<{ isFile: () => boolean, birthtimeMs: number, mtimeMs: number, size: number }>} [o.stat] how a file is stat'ed, without following a link (a test's)
 * @param {number} [o.listingsMax] how many folder listings one scan may spend finding working folders (a test's)
 * @param {(pid: number) => Promise<string | null>} [o.startOf] the start time of a process as the registry writes it (`procStart`): with it a registry file whose process is another one that reused the number is told apart, and a session can be said to run or not; without it a live pid only says the session MAY run, and `busy` is `null` (unknown)
 */
function createClaudeNativeSessions({
  alive = pidAlive,
  stat = (file) => fs.promises.lstat(file),
  startOf,
  listingsMax = LISTINGS_MAX,
} = {}) {
  /** Project folders that are folders (a link in their place is not followed) and the session files in them (a link in their place is not one). @param {string} dir @returns {Promise<import('node:fs').Dirent[]>} */
  const entries = (dir) => fs.promises.readdir(dir, { withFileTypes: true });
  /** The folders listings of one scan, and what it has spent. @type {Map<string, Promise<import('node:fs').Dirent[]>>} */
  let listings = new Map();
  /** Whether this scan wanted a listing past those it may spend: what it could not place then was not reached, so the scan is partial. */
  let spent = false;
  /** Each session's transcript as the last complete scan found it, with what a partial scan since found added (the newest file of an id), newest scan first: the only file a title is read from. @type {Map<string, string>} */
  let files = new Map();
  /** @param {string} dir */
  const listing = (dir) => {
    const kept = listings.get(dir);
    if (kept) return kept;
    if (listings.size >= listingsMax) {
      spent = true;
      return Promise.resolve([]);
    }
    const read = entries(dir).catch((error) => (noteIgnored('list a folder to find a working folder', error, NOTHING), []));
    listings.set(dir, read);
    return read;
  };
  /** Where a project folder's working folder is, among what the Host shares. @param {string} project @param {(folder: string) => Promise<boolean>} shares @param {string[]} roots @returns {Promise<{ mayBeIn: boolean, dir?: string, unplaced?: boolean, unreached?: boolean }>} */
  async function placeOf(project, shares, roots) {
    // a name that cannot be below a shared folder is outside, found without a listing
    if (restsBelow(project, roots).length === 0) return { mayBeIn: false };
    const folders = await foldersOfProject(project, listing, roots);
    for (const folder of folders) if (await shares(folder)) return { mayBeIn: true, dir: folder };
    if (folders.length > 0) return { mayBeIn: false };
    // no folder found at all is not "outside": it is counted, as not reached when this scan ran out of listings (a later scan may find it), else as unplaced (deleted, unreadable)
    return spent ? { mayBeIn: false, unreached: true } : { mayBeIn: false, unplaced: true };
  }
  return {
    family: /** @type {const} */ ('claude'),
    /**
     * Every session's transcript by `lstat` only, newest first, but MoPilot's own (marked by their id when MoPilot started them): no transcript is opened, and a link where a project folder or a transcript should be is not followed. A folder that cannot be read (another user's, gone) is skipped, and a scan that runs past its time budget stops and says so.
     * @param {{ limit?: number, budgetMs?: number, now?: () => number, shares?: (folder: string) => Promise<boolean>, roots?: () => Promise<string[]> }} [o] `shares`: whether the Host shares a folder, so each session says whether its working folder is one (no title is read for a session that is not); `roots`: the folders it shares, as real paths, the only places a working folder is looked for (without them, nothing is placed)
     * @returns {Promise<{ sessions: Found[], truncated: boolean, unplaced?: number, unreached?: number }>} `unplaced`: how many sessions' working folder could not be found at all (deleted, unreadable), which are neither shown nor outside; `unreached`: how many were not placed because the scan ran out of folder listings
     */
    async list({ limit = 500, budgetMs = 5000, now = Date.now, shares, roots } = {}) {
      const root = projectsRoot();
      const started = now();
      listings = new Map();
      spent = false;
      /** @type {Found[]} */
      const found = [];
      let truncated = false;
      /** @type {import('node:fs').Dirent[]} */
      let dirs = [];
      try {
        dirs = await entries(root);
      } catch (error) {
        noteIgnored('list the Claude Code projects folder', error, NOTHING);
        return { sessions: [], truncated: false };
      }
      const shared = shares && roots ? await roots() : [];
      // the sessions MoPilot started carry its mark (ownSessions.cjs): they are its chats, never a session started outside it
      const own = await ownSessionIds();
      const late = () => now() - started > budgetMs;
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        if (late()) {
          truncated = true;
          break;
        }
        /** @type {import('node:fs').Dirent[]} */
        let files = [];
        try {
          files = await entries(path.join(root, d.name));
        } catch (error) {
          noteIgnored('list a Claude Code project folder', error, NOTHING);
          continue;
        }
        const place = shares ? await placeOf(d.name, shares, shared) : null;
        for (const f of files) {
          const id = TRANSCRIPT.exec(f.name)?.[1];
          if (!id || !f.isFile() || own.has(id)) continue;
          // the budget holds within a folder too: one with many thousands of sessions cannot run past it
          if (late()) {
            truncated = true;
            break;
          }
          try {
            const file = path.join(root, d.name, f.name);
            const st = await stat(file);
            if (st.isFile())
              found.push({
                id,
                file,
                createdAt: Math.round(st.birthtimeMs || st.mtimeMs),
                updatedAt: Math.round(st.mtimeMs),
                size: st.size,
                ...(place
                  ? {
                      mayBeIn: place.mayBeIn,
                      ...(place.dir ? { dir: place.dir } : {}),
                      ...(place.unplaced ? { unplaced: true } : {}),
                      ...(place.unreached ? { unreached: true } : {}),
                    }
                  : {}),
              });
          } catch (error) {
            // deleted between the listing and the stat
            noteIgnored('stat a Claude Code transcript', error, NOTHING);
          }
        }
      }
      found.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      // the same id in two project folders (a session moved) is one session: the newest file
      const seen = new Set();
      const all = found.filter((s) => !seen.has(s.id) && seen.add(s.id));
      // only a session that may be listed keeps its file: titles and reads are asked only for listed sessions, so one outside the shared folders never takes a carried place
      const scanned = (shares ? all.filter((s) => s.mayBeIn) : all).map(
        (s) => /** @type {[string, string]} every found session has its file */ ([s.id, s.file]),
      );
      // a partial scan keeps the files of the sessions it did not reach (the index keeps their rows, so they must stay readable), at most a bound of them, those kept longest dropped first; a complete one replaces them, so a deleted session goes
      // (carried is what this scan did not keep, not what it did not see: a session it found but could not place for want of listings keeps the file an earlier scan gave it)
      const kept = new Set(scanned.map(([key]) => key));
      const carried = truncated || spent ? [...files].filter(([key]) => !kept.has(key)).slice(0, limit * CARRIED_PER_ROW) : [];
      files = new Map([...scanned, ...carried]);
      // the window of the newest `limit` is cut among the sessions that may be shown, so sessions outside the shared folders never push the shared ones out of it
      const sessions = (shares ? all.filter((s) => s.mayBeIn) : all)
        .slice(0, limit)
        .map(({ unplaced: _unplaced, unreached: _unreached, file: _file, ...s }) => s);
      const unplaced = shares ? all.filter((s) => s.unplaced).length : undefined;
      const unreached = all.filter((s) => s.unreached).length;
      // `truncated`: the time budget or the folder listings ran out (what it did not reach is unknown, so nothing may be removed for it); a list cut to the newest `limit` is a complete window
      return {
        sessions,
        truncated: truncated || spent,
        ...(unplaced === undefined ? {} : { unplaced }),
        ...(unreached > 0 ? { unreached } : {}),
      };
    },
    /**
     * Some sessions' titles, each its first user prompt read from the head of the transcript the last scan found (nothing past that prompt, and no custom title or summary from its tail: ask only for sessions that may be shown), with the folder it was typed in and whether that folder is still there. A session the last scan did not find, or whose head cannot be read, gets `format: 'unknown'` and no title, never an error.
     * @param {string[]} ids at most TITLES_MAX are looked at
     * @returns {Promise<Map<string, { title?: string, folder?: string, folderMissing?: boolean, format?: 'unknown' }>>}
     */
    async titles(ids) {
      /** @type {Map<string, { title?: string, folder?: string, folderMissing?: boolean, format?: 'unknown' }>} */
      const out = new Map();
      const wanted = ids.slice(0, TITLES_MAX);
      /** @param {string} id */
      const one = async (id) => {
        const file = files.get(id);
        if (!file) return void out.set(id, { format: 'unknown' });
        try {
          const head = await headTitle(file);
          if (!head) return void out.set(id, { format: 'unknown' });
          const folder = head.folder && path.isAbsolute(head.folder) ? head.folder : undefined;
          const missing = folder ? !(await exists(folder)) : false;
          out.set(id, {
            ...(head.title ? { title: head.title } : {}),
            ...(folder ? { folder } : {}),
            ...(missing ? { folderMissing: true } : {}),
          });
        } catch (error) {
          // gone, made a link or unreadable since the scan
          noteIgnored('read a Claude Code session title', error);
          out.set(id, { format: 'unknown' });
        }
      };
      for (let i = 0; i < wanted.length; i += TITLES_AT_ONCE) await Promise.all(wanted.slice(i, i + TITLES_AT_ONCE).map(one));
      return out;
    },
    /**
     * The whole lines of a session's transcript, the one the last scan found, from a place a read before gave (nativeLines.cjs: a plain file only, bounded, a torn last line left). A session the last scan did not find is gone (`ENOENT`), as is one whose file was deleted since.
     * @param {string} id @param {Parameters<typeof transcriptLines>[1]} [o]
     */
    lines(id, o) {
      const file = files.get(id);
      if (!file) throw Object.assign(new Error('No transcript of that session was found.'), { code: 'ENOENT' });
      return transcriptLines(file, o);
    },
    /**
     * The sessions a process may run right now, from the CLI's registry (`<config>/sessions/<pid>.json`, read, never written, and only a plain file: a link, a pipe or anything else is not one): a file whose process is gone, or is not the one that wrote it, is stale and counts for nothing. `busy` is whether the session works, and `null` when this adapter cannot tell (no way to verify the process).
     * @returns {Promise<Map<string, { app: 'desktop' | 'terminal' | 'sdk' | null, busy: boolean | null }>>}
     */
    async live() {
      /** @type {Map<string, { app: 'desktop' | 'terminal' | 'sdk' | null, busy: boolean | null }>} */
      const out = new Map();
      const dir = path.join(sharedRoot(), 'sessions');
      /** @type {import('node:fs').Dirent[]} */
      let names = [];
      try {
        names = await entries(dir);
      } catch (error) {
        noteIgnored('list the Claude Code session registry', error, NOTHING);
        return out;
      }
      for (const n of names) {
        if (!/^\d+\.json$/.test(n.name) || !n.isFile()) continue;
        try {
          const file = path.join(dir, n.name);
          const st = await stat(file);
          if (!st.isFile() || st.size > REGISTRY_MAX) continue;
          const doc = JSON.parse(await fs.promises.readFile(file, 'utf8'));
          // process 0 and negative numbers are groups and "every process" to a signal, not a process
          if (!doc || typeof doc !== 'object' || !Number.isSafeInteger(doc.pid) || doc.pid <= 0 || typeof doc.sessionId !== 'string')
            continue;
          if (!alive(doc.pid)) continue;
          if (startOf && typeof doc.procStart === 'string' && (await startOf(doc.pid)) !== doc.procStart) continue;
          out.set(doc.sessionId, {
            app: appOfEntrypoint(doc.entrypoint),
            busy: startOf && typeof doc.procStart === 'string' ? doc.status === 'busy' : null,
          });
        } catch (error) {
          // torn while the CLI wrote it, or gone: it counts for nothing
          noteIgnored('read a Claude Code session registry file', error, NOTHING);
        }
      }
      return out;
    },
  };
}

/** @param {number} pid */
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {any} */ (error)?.code === 'EPERM';
  }
}

/** @param {string} dir */
const exists = (dir) =>
  fs.promises.stat(dir).then(
    (s) => s.isDirectory(),
    () => false,
  );

module.exports = { createClaudeNativeSessions, appOfEntrypoint, encodeProject, foldersOfProject, TITLES_MAX };
