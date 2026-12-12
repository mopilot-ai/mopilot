// This machine's plan usage per login, for `host.usage` (./methods/planUsage.mjs): Claude Code's logins through its harness's own schedule, Codex's one sign-in through its app-server, and the basic harnesses with a reader; the same projection the Mac sends (electron/harness/planUsage/projection.cjs), never a credential or a provider's error.
import { createRequire } from 'node:module';
import os from 'node:os';
import { acpHarnesses, which as findOnPath } from './acp.mjs';

const require = createRequire(import.meta.url);
const { codexWindows, claudeReading, wireWindow, basicRead, inTime } = require('../../electron/harness/planUsage/projection.cjs');
const { BasicUsageService } = require('../../electron/harness/planUsage/index.cjs');
const { runQuiet } = require('../../electron/harness/planUsage/runQuiet.cjs');
const { UsageRefresh } = require('../../electron/identity/contract/usageRefresh.cjs');
const harnessQuirks = require('../../electron/harness/quirks/index.cjs');
const { clock } = require('../../electron/platform/ports/clock.cjs');
const { noteIgnored } = require('../../electron/ignored.cjs');

const CODEX_TIMEOUT_MS = 30_000;

/** @typedef {{ harness: string, account: string, label: string, active: boolean, status: string, state: 'available' | 'unavailable' | 'unsupported' | 'signin', windows: object[] }} Row */

/**
 * @param {object} o
 * @param {{ running: () => any }} o.claude the factory createClaudeFamily returned
 * @param {{ running: () => any }} o.codex the factory createCodexFamily returned
 * @param {{ has: (harness: string) => boolean } | null | undefined} o.leases what the app lent (./credentialLease.mjs): a Codex running on it has no plan of this machine's to report
 * @param {{ get: (id: string) => boolean }} o.signedIn
 * @param {string} o.dataDir
 * @param {NodeJS.ProcessEnv} o.env
 * @param {string} [o.home]
 * @param {typeof fetch} [o.fetch]
 * @param {typeof findOnPath} [o.which]
 * @param {(o: { dataDir: string, env: NodeJS.ProcessEnv }) => { id: string, bin: string | null }[]} [o.list]
 * @param {any} [o.service] the basic harnesses' reader service
 */
export function createHostPlanUsage({
  claude,
  codex,
  leases,
  signedIn,
  dataDir,
  env,
  home = os.homedir(),
  fetch: fetchFn = globalThis.fetch,
  which = findOnPath,
  list = acpHarnesses,
  service,
}) {
  const labelOf = (/** @type {string} */ id) => harnessQuirks.describe(id)?.label ?? id;
  const basic =
    service ??
    new BasicUsageService({
      list: () =>
        list({ dataDir, env }).flatMap((h) =>
          h.bin && signedIn.get(h.id) ? [{ id: h.id, label: labelOf(h.id), state: 'admitted', bin: h.bin }] : [],
        ),
      env: () => env,
      home,
      fetch: fetchFn,
      run: runQuiet,
    });
  const schedule = new UsageRefresh({ now: () => clock.now() });
  /** Codex's last reading, by its own measurement time. @type {{ at: number, windows: any[] } | null} */
  let codexRead = null;
  /** The last check found Codex signed out: said again while the schedule backs off from asking. */
  let codexOut = false;

  /** @returns {Promise<Row[]>} */
  async function claudeRows(/** @type {string} */ reason, /** @type {number} */ now) {
    const api = claude.running();
    // a Host without Claude Code has no Claude login to speak of
    if (!api || !(await api.claude.findBinary(api.bin()))) return [];
    await inTime(api.readLogin());
    return Promise.all(
      api.logins().map(async (/** @type {any} */ login) => {
        const base = { harness: 'claude', account: login.id, label: login.label, active: login.active, status: login.state };
        if (login.state !== 'ok') return { ...base, state: 'signin', windows: [] };
        if (login.billing !== 'subscription') return { ...base, state: 'unsupported', windows: [] };
        /** @type {any[]} */
        let windows = [];
        try {
          const read = /** @type {any} */ (await inTime(api.claude.identity.readUsageResult(login.id, reason, api.bin())));
          if (read && read.state !== 'retired') windows = claudeReading(read);
        } catch (error) {
          noteIgnored("read a Claude Code login's usage on this Host", error);
        }
        return { ...base, state: windows.length ? 'available' : 'unavailable', windows: windows.map((w) => wireWindow(w, now)) };
      }),
    );
  }

  /** Reads Codex's sign-in and windows on the schedule; the answer is kept however long it takes. */
  function readCodex(/** @type {any} */ running, /** @type {any} */ reason) {
    return schedule.refresh('codex', { reason, hot: false, measuredAt: codexRead?.at }, async () => {
      // a sign-in or sign-out while this reads makes its answer another login's
      const current = schedule.capture('codex');
      try {
        await running.check();
        // an app-server that never answers must not hold every later read
        const answer = await running.codex.request('account/rateLimits/read', {}, { timeoutMs: CODEX_TIMEOUT_MS });
        const windows = codexWindows(answer?.rateLimitsByLimitId?.codex ?? answer?.rateLimits);
        if (!current()) return;
        codexOut = false;
        if (!windows.length) return { refused: true };
        codexRead = { at: clock.now(), windows };
        return { measuredAt: codexRead.at };
      } catch (error) {
        if (current()) codexOut = /** @type {any} */ (error)?.code === 'harness_not_configured';
        throw error;
      }
    });
  }

  /** @returns {Promise<Row[]>} */
  async function codexRows(/** @type {any} */ reason, /** @type {number} */ now) {
    const running = codex.running();
    if (!running || !which('codex', env)) return [];
    const base = { harness: 'codex', account: 'default', label: 'This machine', active: true };
    const row = (/** @type {string} */ status, /** @type {Row['state']} */ state, /** @type {any[]} */ windows = []) => [
      { ...base, status, state, windows: windows.map((w) => wireWindow(w, now)) },
    ];
    // a key or an organization's lease the app lent is not this machine's plan
    if (leases?.has('codex')) return row('ok', 'unsupported');
    try {
      await inTime(readCodex(running, reason));
    } catch (error) {
      if (!codexOut) noteIgnored("read Codex's usage on this Host", error);
    }
    if (codexOut) return row('signedOut', 'signin');
    const read = codexRead;
    return read
      ? row(
          'ok',
          'available',
          read.windows.map((w) => ({ ...w, at: read.at })),
        )
      : row('ok', 'unavailable');
  }

  /** @returns {Promise<Row[]>} */
  async function basicRows(/** @type {any} */ reason, /** @type {number} */ now) {
    // a harness that signed out or went away leaves its figures behind
    basic.payload();
    return Promise.all(
      basic.readable().map(async (/** @type {string} */ id) => ({
        harness: 'acp',
        account: id,
        label: labelOf(id),
        active: true,
        status: 'ok',
        ...(await basicRead(basic, id, reason, now)),
      })),
    );
  }

  /** One agent's rows, or none when its source fails: the others are still said, and the error's words stay here. */
  const only = (/** @type {Promise<Row[]>} */ rows) =>
    rows.catch((error) => {
      noteIgnored("read an agent's plan usage on this Host", error);
      return [];
    });

  /** A harness signed in or out here: what was read of the login before is dropped. @param {string} harness */
  function changed(harness) {
    if (harness === 'codex') {
      schedule.forget('codex');
      codexRead = null;
      codexOut = false;
    } else basic.forget(harness);
  }

  /** Every login's usage; `refresh` asks the schedules to read now what they would otherwise keep. @param {{ refresh: boolean }} p */
  async function read({ refresh }) {
    const reason = refresh ? 'now' : 'surface';
    const now = clock.now();
    const rows = await Promise.all([claudeRows(reason, now), codexRows(reason, now), basicRows(reason, now)].map(only));
    return { scope: 'local', accounts: rows.flat() };
  }
  // told of a sign-in and a sign-out as the families are (./login.mjs)
  return Object.assign(read, { signedIn: changed, signedOut: changed });
}
