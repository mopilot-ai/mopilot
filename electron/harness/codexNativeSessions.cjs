// Codex's own threads on this machine, the ones a person started outside MoPilot, as the Host lists them (#5576, Phase 4): asked of the Host's own `codex app-server` (`thread/list`), never from Codex's SQLite file (a running Codex holds it open). This adapter owns the thread ids and what the app-server says of a thread; the Host's discoverer sees rows and a capability only.

/** The thread sources a native list takes: the apps a person works in. Never a sub-agent's thread (`subAgent*`) or an unknown source. */
const SOURCES = ['cli', 'vscode', 'exec', 'appServer'];
/** What one `thread/list` page asks for (the app-server cuts it further if it wants). */
const PAGE = 100;
/** A thread id as Codex makes it (a UUID); anything else is not one of its threads. */
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The originators of MoPilot's own Codex chats (this Host's `mopilot_host`, the app's `mopilot-code`, the older `sage_*`): they are chats of MoPilot, never native rows. */
const OWN_ORIGINATOR = /^(mopilot|sage)/i;

/**
 * Which app an `originator` stands for: the Codex desktop app, or a terminal (`codex` itself, `codex exec`); null when it is not known.
 * @param {unknown} originator
 * @returns {'desktop' | 'terminal' | null}
 */
function appOfOriginator(originator) {
  if (typeof originator !== 'string') return null;
  if (/desktop/i.test(originator)) return 'desktop';
  return /^codex_(exec|cli)/i.test(originator) || originator === 'codex-tui' ? 'terminal' : null;
}

/** A Codex time in milliseconds: the app-server counts seconds, a file may count milliseconds. @param {unknown} n @returns {number | null} */
const msOf = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n < 1e11 ? n * 1000 : n) : null);

/**
 * @param {object} o
 * @param {(method: string, params: object, o: { timeoutMs: number }) => Promise<any>} o.request one request to the Host's Codex app-server, given up after `timeoutMs` (it refuses when Codex is not installed or signed in, which is the answer)
 */
function createCodexNativeSessions({ request }) {
  /** What the last list said of each thread (its title, folder, app): `titles` answers from it, so nothing is asked twice. @type {Map<string, { title?: string, folder?: string, app?: 'desktop' | 'terminal' | 'sdk' | null, format?: 'unknown' }>} */
  let details = new Map();
  return {
    family: /** @type {const} */ ('codex'),
    /**
     * The newest threads (not archived), by the app-server's state database: no rollout is opened. Each page waits only for what is left of `budgetMs`; a later page that fails or runs out of time ends the list with the pages already read (`truncated`), only a first page that fails is the answer. A thread whose id or times are not what Codex writes is kept as `format: 'unknown'` (never dropped silently, never trusted), this Host's own threads and sub-agents' are left out.
     * @param {{ limit?: number, budgetMs?: number, now?: () => number }} [o]
     */
    async list({ limit = 500, budgetMs = 5000, now = Date.now } = {}) {
      const started = now();
      /** @type {{ id: string, createdAt: number, updatedAt: number }[]} */
      const sessions = [];
      const next = new Map();
      let cursor = null;
      let truncated = false;
      let pages = 0;
      do {
        const left = budgetMs - (now() - started);
        if (left <= 0) {
          truncated = true;
          break;
        }
        let page;
        try {
          page = await request(
            'thread/list',
            {
              limit: Math.min(PAGE, limit - sessions.length),
              ...(cursor ? { cursor } : {}),
              sortKey: 'updated_at',
              sourceKinds: SOURCES,
              archived: false,
              useStateDbOnly: true,
            },
            { timeoutMs: left },
          );
        } catch (e) {
          // the first page's refusal is the answer (not installed, not signed in, not started); a later one keeps what was read
          if (pages === 0) throw e;
          truncated = true;
          break;
        }
        pages++;
        for (const t of Array.isArray(page?.data) ? page.data : []) {
          if (
            !t ||
            typeof t !== 'object' ||
            typeof t.id !== 'string' ||
            !THREAD_ID.test(t.id) ||
            (typeof t.originator === 'string' && OWN_ORIGINATOR.test(t.originator)) ||
            next.has(t.id)
          )
            continue;
          const updated = msOf(t.updatedAt);
          const created = msOf(t.createdAt);
          const drifted = updated === null || created === null;
          const title = [t.name, t.preview].find((x) => typeof x === 'string' && x.trim());
          const folder = typeof t.cwd === 'string' && t.cwd.startsWith('/') ? t.cwd : undefined;
          // a time Codex does not give stays what the other one says (or none): never "now", which would move the row at every scan
          sessions.push({ id: t.id, createdAt: created ?? updated ?? 0, updatedAt: updated ?? created ?? 0 });
          next.set(t.id, {
            ...(title ? { title: title.trim().slice(0, 200) } : {}),
            ...(folder ? { folder } : {}),
            ...(drifted ? { format: /** @type {const} */ ('unknown') } : {}),
            app: appOfOriginator(t.originator),
          });
        }
        cursor = typeof page?.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
      } while (cursor && sessions.length < limit);
      details = next;
      sessions.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      return { sessions, truncated };
    },
    /** What the last list said of some threads. @param {string[]} ids */
    async titles(ids) {
      const out = new Map();
      for (const id of ids) {
        const d = details.get(id);
        if (d)
          out.set(id, {
            ...(d.title ? { title: d.title } : {}),
            ...(d.folder ? { folder: d.folder } : {}),
            ...(d.format ? { format: d.format } : {}),
            ...(d.app ? { app: d.app } : {}),
          });
      }
      return out;
    },
    /** Which threads run now cannot be said: the app-server knows only the threads it has loaded, so no row is idle for it (until the process scan of a later slice). @returns {Promise<null>} */
    async live() {
      return null;
    },
  };
}

module.exports = { createCodexNativeSessions, appOfOriginator, msOf, SOURCES };
