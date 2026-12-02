// The native-session adapters of the ACP agents that keep their sessions in a SQLite file (#5576): opencode (`~/.local/share/opencode/opencode.db`, table `session`) and Antigravity (`~/.gemini/antigravity-cli/conversation_summaries.db`). Each answers the discoverer's `NativeCapability` (list by state, titles, live) from a read-only open: nothing of the agent is started, written or kept open, and a file that is missing, locked or in a layout this does not know lists nothing rather than failing the scan.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** How long a locked file is waited for before the adapter reads it as it is on disk. */
const BUSY_MS = 500;
/** The longest title a row carries. */
const TITLE_MAX = 200;

/** A time in milliseconds from a number (seconds or milliseconds) or an ISO-like text; null when it is neither. @param {unknown} v @returns {number | null} */
export function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.round(v < 1e11 ? v * 1000 : v);
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v.trim().replace(' ', 'T'));
    return Number.isFinite(t) && t > 0 ? t : null;
  }
  return null;
}

/**
 * Runs `read` on a read-only handle of `file`; a locked file is retried once as an immutable snapshot of what is on disk (a WAL not yet merged is then not seen, which a listing tolerates). A missing file or any other failure gives `fallback`.
 * @template T
 * @param {string} file @param {(db: import('node:sqlite').DatabaseSync) => T} read @param {T} fallback
 * @param {() => Promise<typeof import('node:sqlite')>} [load] a test's stand-in for the module
 * @returns {Promise<T>}
 */
export async function readOnly(file, read, fallback, load = () => import('node:sqlite')) {
  if (!fs.existsSync(file)) return fallback;
  const { DatabaseSync } = await load();
  for (const target of [file, `${pathToFileURL(file).href}?mode=ro&immutable=1`]) {
    /** @type {import('node:sqlite').DatabaseSync | undefined} */
    let db;
    try {
      db = new DatabaseSync(target, { readOnly: true, timeout: BUSY_MS });
      return read(db);
    } catch {
      // locked, a layout it cannot read, or not a database: the next way, then nothing
    } finally {
      db?.close();
    }
  }
  return fallback;
}

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, TITLE_MAX) : undefined);

/** @typedef {{ id: string, createdAt: number, updatedAt: number }} Row */
/** @typedef {{ title?: string, folder?: string, format?: 'unknown' }} Detail */

/**
 * The capability over a function that reads every session row: its newest `limit`, and what the last list said of each for `titles`. Never a running one's busy state (`live` says null: it cannot tell).
 * @param {string} family @param {string} label how the discoverer's notes name it
 * @param {() => Promise<{ row: Row, detail: Detail }[]>} rows
 */
function capabilityOf(family, label, rows) {
  /** @type {Map<string, Detail>} */
  let details = new Map();
  return {
    family: /** @type {`acp:${string}`} */ (family),
    label,
    /** @param {{ limit?: number }} [o] */
    async list({ limit = 500 } = {}) {
      const all = (await rows()).sort((a, b) => b.row.updatedAt - a.row.updatedAt || a.row.id.localeCompare(b.row.id));
      const kept = all.slice(0, limit);
      details = new Map(kept.map((r) => [r.row.id, r.detail]));
      return { sessions: kept.map((r) => r.row), truncated: all.length > kept.length };
    },
    /** @param {string[]} ids */
    async titles(ids) {
      /** @type {Map<string, Detail>} */
      const out = new Map();
      for (const id of ids) {
        const d = details.get(id);
        if (d) out.set(id, d);
      }
      return out;
    },
    /** @returns {Promise<Map<string, { app: null, busy: boolean | null }> | null>} */
    async live() {
      return null;
    },
  };
}

/**
 * opencode's sessions: the `session` table of its database, never a sub-agent's (`parent_id` set) or an archived one. The 1.x layout names `directory`, `time_created`, `time_updated` and `time_archived` (milliseconds); a layout that names its columns otherwise (2.x) is read by the first of the usual names each is found under.
 * @param {{ home?: string, file?: string, load?: Parameters<typeof readOnly>[3] }} [o]
 */
export function opencodeNativeSessions({
  home = os.homedir(),
  file = path.join(home, '.local', 'share', 'opencode', 'opencode.db'),
  load,
} = {}) {
  return capabilityOf('acp:opencode', 'opencode', () =>
    readOnly(
      file,
      (db) => {
        const cols = new Set(
          db
            .prepare('PRAGMA table_info(session)')
            .all()
            .map((c) => String(/** @type {any} */ (c).name)),
        );
        /** @param {string[]} names */
        const pick = (...names) => names.find((n) => cols.has(n));
        const id = pick('id');
        if (!id) return [];
        const updated = pick('time_updated', 'updated_at', 'updatedAt', 'time_created');
        const created = pick('time_created', 'created_at', 'createdAt', 'time_updated');
        const dir = pick('directory', 'cwd', 'path');
        const title = pick('title', 'name');
        const parent = pick('parent_id', 'parentID', 'parent_session_id');
        const archived = pick('time_archived', 'archived_at', 'archived');
        const select = [id, updated, created, dir, title, parent, archived].filter((c, i, a) => c && a.indexOf(c) === i);
        const where = [parent && `(${parent} IS NULL OR ${parent} = '')`, archived && `(${archived} IS NULL OR ${archived} = 0)`].filter(
          Boolean,
        );
        const sql = `SELECT ${select.map((c) => `"${c}"`).join(', ')} FROM session${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
        return db
          .prepare(sql)
          .all()
          .flatMap((r) => {
            const row = /** @type {Record<string, unknown>} */ (r);
            const sid = text(row[id]);
            const u = updated ? msOf(row[updated]) : null;
            const c = created ? msOf(row[created]) : null;
            if (!sid) return [];
            const folder = dir && typeof row[dir] === 'string' && String(row[dir]).startsWith('/') ? String(row[dir]) : undefined;
            const t = title ? text(row[title]) : undefined;
            return [
              {
                row: { id: sid, createdAt: c ?? u ?? 0, updatedAt: u ?? c ?? 0 },
                detail: {
                  ...(t ? { title: t } : {}),
                  ...(folder ? { folder } : {}),
                  ...(u === null || c === null ? { format: /** @type {const} */ ('unknown') } : {}),
                },
              },
            ];
          });
      },
      [],
      load,
    ),
  );
}

/** The folder a workspace URI list names first: `["file:///Users/me/app"]`. @param {unknown} uris @returns {string | undefined} */
export function folderOfUris(uris) {
  try {
    const list = JSON.parse(String(uris));
    const first = Array.isArray(list) ? list.find((u) => typeof u === 'string' && u.startsWith('file://')) : undefined;
    const p = first ? fileURLToPath(first) : '';
    return p.startsWith('/') ? p : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Antigravity's conversations: `conversation_summaries`, never a sub-agent's (a parent or nesting) or a killed one; its folder is the first workspace URI, its busy state the run status (`CASCADE_RUN_STATUS_IDLE` is idle).
 * @param {{ home?: string, file?: string, load?: Parameters<typeof readOnly>[3] }} [o]
 */
export function antigravityNativeSessions({
  home = os.homedir(),
  file = path.join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'),
  load,
} = {}) {
  /** @type {Map<string, boolean>} */
  let busy = new Map();
  const base = capabilityOf('acp:antigravity', 'Antigravity', async () => {
    const all = await readOnly(
      file,
      (db) =>
        db
          .prepare(
            `SELECT conversation_id, title, preview, last_modified_time, last_user_input_time, workspace_uris, status, not_fully_idle FROM conversation_summaries WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '') AND (nesting_depth IS NULL OR nesting_depth = 0) AND (killed IS NULL OR killed = 0)`,
          )
          .all(),
      [],
      load,
    );
    busy = new Map();
    return all.flatMap((r) => {
      const row = /** @type {Record<string, unknown>} */ (r);
      const id = text(row.conversation_id);
      if (!id) return [];
      const u = msOf(row.last_modified_time);
      const c = msOf(row.last_user_input_time);
      const folder = folderOfUris(row.workspace_uris);
      const t = text(row.title) ?? text(row.preview);
      busy.set(id, (typeof row.status === 'string' && row.status !== '' && !/IDLE$/.test(row.status)) || Number(row.not_fully_idle) === 1);
      return [
        {
          row: { id, createdAt: c ?? u ?? 0, updatedAt: u ?? c ?? 0 },
          detail: {
            ...(t ? { title: t } : {}),
            ...(folder ? { folder } : {}),
            ...(u === null ? { format: /** @type {const} */ ('unknown') } : {}),
          },
        },
      ];
    });
  });
  return {
    ...base,
    /** What the last list saw running: the app is not told, only whether a run is in progress. */
    async live() {
      return new Map([...busy].map(([id, b]) => [id, { app: null, busy: b }]));
    },
  };
}

/** The adapters of every ACP agent that keeps its sessions in a SQLite file, for the Host's discoverers. */
export const acpNative = () => [opencodeNativeSessions(), antigravityNativeSessions()];
