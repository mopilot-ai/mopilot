// The methods the Linux helper serves: observe only. It lists apps and windows and reads a window's accessibility tree,
// each through the deny floor; every other method (input, clipboard, control, screenshots, scripts and the rest) is
// answered `unsupported`, so nothing here can act on the desktop.
import { accessibilityTree } from './axTree.mjs';
import { internal, invalidParams, noWindows, refused, unsupported } from './errors.mjs';
import { BLOCKED } from './floor.mjs';

export const BUNDLE_ID = 'ai.mopilot.code.computer-use.linux';
export const VERSION = '0.1.0';
/** All the runtime time one request may take, queueing included: less than main's 30 s call timeout, so main gets a reply. */
export const REQUEST_BUDGET_MS = 25_000;
const NO_SCREENSHOT = 'screenshots are off, because what else is in the captured region cannot be checked';
const NO_TARGET = "which app or window is in front can't be read";
const NOT_RUNNING = 'no running app by that name or id is visible to computer use on Linux (only running apps can be found)';
/** The control state: this helper never takes control. */
const IDLE = Object.freeze({ controlling: false, paused: null, tapInstalled: false });

const strings = (value) => (Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null);

/**
 * @param {{ floor: ReturnType<typeof import('./floor.mjs').createFloor>,
 *           runtime: ReturnType<typeof import('./orcaRuntime.mjs').createOrcaRuntime>, wayland: boolean, pid?: number,
 *           budgetMs?: number }} o
 *   wayland: window positions cannot be trusted
 */
export function createService({ floor, runtime, wayland, pid = process.pid, budgetMs = REQUEST_BUDGET_MS }) {
  /** Every running app the runtime sees, with the floor's verdict on it. */
  const running = async (by) =>
    (await runtime.listApps(by)).map((app) => ({ pid: app.pid, name: app.name, verdict: floor.check(app.pid, app.name) }));

  /** The app a read is about: running, shown by the floor and, when main names its grants, one of them. */
  async function appFor(p, by) {
    if (!Number.isInteger(p.pid)) throw unsupported('this read without a pid', NO_TARGET);
    const found = (await running(by)).find((a) => a.pid === p.pid);
    if (!found) throw noWindows('the app has no window visible to accessibility');
    if (found.verdict.ok === false) throw refused(found.verdict.why);
    const granted = strings(p.bundleIds);
    const id = found.verdict.id;
    if (p.bundleIds !== undefined && !granted?.some((g) => g.toLowerCase() === id)) throw refused(`not approved (${found.name})`);
    return { pid: p.pid, id, name: found.name };
  }

  /** What was read is of that app still: its pid, and the floor's verdict on the name it answered with. */
  function checkRead(app, read) {
    const verdict = floor.check(app.pid, String(read?.name ?? ''));
    if (verdict.ok === false) throw refused(verdict.why);
    if (read?.pid !== app.pid || verdict.id !== app.id) throw refused('not the app that was asked for');
  }

  /** A query refused by the floor; `blocked` marks the user's own list. */
  const denied = (query, why) => ({ query, app: null, refused: why, ...(why === BLOCKED ? { blocked: true } : {}) });

  /** An app as `apps.resolve` answers a query. */
  function resolved(query, apps) {
    const q = query.trim().toLowerCase();
    const rule = floor.ruleFor(q);
    if (rule) return denied(query, rule);
    const named = apps.filter((a) => a.name.toLowerCase() === q);
    const shown =
      apps.find((a) => a.verdict.ok && (a.verdict.id === q || a.verdict.path.toLowerCase() === q)) ?? named.find((a) => a.verdict.ok);
    if (shown?.verdict.ok) {
      const { id, path } = shown.verdict;
      return {
        query,
        app: { bundleId: id, name: shown.name, displayName: shown.name, path, running: true, pid: shown.pid },
        viewOnly: true,
      };
    }
    const hidden = named[0]?.verdict;
    return hidden && hidden.ok === false ? denied(query, hidden.why) : { query, app: null, reason: NOT_RUNNING };
  }

  const methods = {
    async hello(_p, by) {
      // the runtime answers only with PyGObject, a desktop session and the accessibility bus: without them the launch fails
      const capabilities = await runtime.handshake(by);
      if (capabilities?.platform !== 'linux' || capabilities.protocolVersion !== 1)
        throw internal('the accessibility runtime speaks another protocol');
      // Linux has no per-app grants to report
      return { pid, version: VERSION, bundleId: BUNDLE_ID, sourceDigest: '', platform: 'linux', permissions: {} };
    },
    ping: () => ({}),
    shutdown: () => ({}),
    'deny.set'(p) {
      const ids = strings(p.bundleIds);
      if (!ids) throw invalidParams('bundleIds');
      return { rules: floor.setDeny(ids) };
    },
    'permissions.status': () => ({}),
    'permissions.request': () => ({}),
    'permissions.openSettings': () => ({ opened: false }),
    // giving back what is never held: these only report that nothing is
    'control.state': () => IDLE,
    'control.release': () => IDLE,
    'turn.revoke': () => ({ released: false }),
    async 'apps.list'(_p, by) {
      const apps = (await running(by)).flatMap((a) =>
        a.verdict.ok ? [{ pid: a.pid, bundleId: a.verdict.id, name: a.name, frontmost: null, hidden: null }] : [],
      );
      return { apps };
    },
    async 'apps.resolve'(p, by) {
      const queries = strings(p.queries);
      if (!queries) throw invalidParams('queries');
      const apps = await running(by);
      return { apps: queries.slice(0, 50).map((q) => resolved(q, apps)) };
    },
    async 'app.windows'(p, by) {
      const app = await appFor(p, by);
      const reply = await runtime.listWindows(app.pid, by);
      checkRead(app, reply.app);
      const windows = (reply.windows ?? []).map((w) => ({
        window_id: w.index,
        title: w.title,
        is_main: null,
        is_minimized: null,
        is_hidden: w.isOffscreen === true,
        is_off_space: null,
        bounds: { x: wayland ? null : w.x, y: wayland ? null : w.y, width: w.width, height: w.height },
      }));
      return { app: { pid: app.pid, bundleId: app.id, name: app.name, frontmost: null }, windows };
    },
    async 'ax.snapshot'(p, by) {
      const app = await appFor(p, by);
      const index = Number.isInteger(p.windowId) ? p.windowId : undefined;
      const snapshot = await runtime.appState(app.pid, index, by);
      checkRead(app, snapshot?.app);
      const limit = (value, fallback, most) => (Number.isInteger(value) && value > 0 ? Math.min(value, most) : fallback);
      const tree = accessibilityTree(snapshot, {
        name: app.name,
        positions: !wayland,
        maxNodes: limit(p.maxNodes, 1500, 5000),
        maxDepth: limit(p.maxDepth, 25, 60),
      });
      return { app: { pid: app.pid, bundleId: app.id, name: app.name }, ...tree };
    },
  };

  /** @param {string} method @param {Record<string, any>} params @returns {Promise<object>} */
  return async function handle(method, params) {
    if (Object.hasOwn(methods, method)) return methods[method](params, Date.now() + budgetMs);
    if (method === 'screenshot' || method === 'app.screenshot' || method === 'app.zoom') throw unsupported(method, NO_SCREENSHOT);
    if (method === 'target.info') throw unsupported(method, NO_TARGET);
    throw unsupported(method);
  };
}
