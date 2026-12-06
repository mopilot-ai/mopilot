// Each Claude Code login's plan usage as the Host reports it with the login (`usage` in shared/host/logins.mjs): the windows the harness's usage schedule last read or a turn last reported (electron/harness/claude/usageSchedule.cjs), kept so `status` answers at once while a read the schedule finds due runs in the background.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { claudeReading } = require('../../electron/remote/usage.cjs');

/** @typedef {{ label: string, usedPercent: number, resetsAt: number | null }} LoginWindow */

/**
 * @param {{ read: (login: string) => Promise<any>, report: (what: string, error: unknown) => void }} o
 *   read: the schedule's answer for the login (identity `readUsageResult` with a background reason); report: a read that threw (noteIgnored)
 */
export function createLoginUsage({ read, report }) {
  /** @type {Map<string, { windows: LoginWindow[], account: string | null }>} login -> what its last answer said, and the server account it measured */
  const kept = new Map();
  /** logins with a read under way: a second status joins it instead of asking again */
  const asking = new Set();

  /** @param {string} login */
  function ask(login) {
    if (asking.has(login)) return;
    asking.add(login);
    void (async () => {
      try {
        const r = await read(login);
        // an answer for a login that changed under it, or one that says nothing, leaves nothing to show: never another account's figures
        const windows = r && r.state !== 'retired' ? claudeReading(r) : [];
        if (windows.length)
          kept.set(login, {
            windows: windows.map((/** @type {LoginWindow} */ w) => ({
              label: w.label,
              usedPercent: w.usedPercent,
              resetsAt: w.resetsAt ?? null,
            })),
            account: r.account ?? null,
          });
        else kept.delete(login);
      } catch (error) {
        report("read a Claude Code login's plan usage", error);
      } finally {
        asking.delete(login);
      }
    })();
  }

  return {
    /**
     * The windows last known for `login` (none before its first answer), asking the schedule again in the background:
     * it reads only when a read is due, and otherwise answers with its last reading and what turns reported since.
     * `serverId`: the server account the login is now, when known; a reading of another account is never its (the
     * login was signed in again as someone else), as the app's own rows hold (src/harness/claudeUsage.ts usageOfLogin).
     * @param {string} login @param {string | null} [serverId] @returns {LoginWindow[] | undefined}
     */
    of(login, serverId = null) {
      ask(login);
      const last = kept.get(login);
      return last && (!serverId || last.account === serverId) ? last.windows : undefined;
    },
  };
}
