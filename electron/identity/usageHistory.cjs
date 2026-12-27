// The usage history of saved logins in main: each reading of a plan window that main receives (Claude Code's /usage answers, Codex's rate limits) is kept in one file beside account-meta.json, at most one per login and window every 30 minutes, for 60 days. It goes when the login is removed, or the CLI's own login is another account. Windows read it over IPC.
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { readStoreFile, writeAtomic } = require('../platform/fsutil.cjs');
const { isJsonRecord } = require('../../shared/jsonRecord.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { readHistory, recordWindows, keepAccounts, moveAccount } = require('../../shared/usageHistory.mjs');
const { windowLabel } = require('../../shared/usageWindowLabel.mjs');

/** The saved file's shape; one written in another is read as empty. */
const VERSION = 1;

/** @typedef {import('../../shared/usageHistory.mjs').History} History */

class UsageHistory {
  /** @param {{ file: string, io?: typeof fs, now?: () => number }} o */
  constructor({ file, io = fs, now = Date.now }) {
    this.file = file;
    this.io = io;
    this.now = now;
    /** @type {History | null} read at first use */
    this.saved = null;
    /** Called with the whole history after it changed (main tells every window). @type {((history: History) => void) | null} */
    this.onChange = null;
  }

  /** @returns {History} */
  list() {
    if (!this.saved) {
      const data = readStoreFile(this.file, 'the usage history', isJsonRecord).data;
      this.saved = data?.version === VERSION ? readHistory(data.history) : {};
    }
    return this.saved;
  }

  /** @param {History} next */
  put(next) {
    if (next === this.saved) return;
    this.saved = next;
    try {
      writeAtomic(this.file, JSON.stringify({ version: VERSION, history: next }), this.io);
    } catch (error) {
      // the history holds for this run; the next change writes it again
      noteIgnored('save the usage history', error);
    }
    this.onChange?.(next);
  }

  /**
   * A login's plan windows as main just received them.
   * @param {string} harness
   * @param {string} account
   * @param {{ label: string, usedPercent: number, resetsAt?: number | null }[]} windows
   * @param {number} at when they were measured
   */
  record(harness, account, windows, at) {
    this.put(recordWindows(this.list(), harness, account, windows, at, this.now()));
  }

  /** A Codex login's last reading (identity/accounts/records.cjs limitInfo). @param {string} account @param {any} limits */
  recordCodex(account, limits) {
    const windows = [limits?.primary, limits?.secondary].flatMap((w) =>
      w && Number.isFinite(w.usedPercent)
        ? [{ label: windowLabel(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }]
        : [],
    );
    if (windows.length && Number.isFinite(limits?.at)) this.record('codex', account, windows, limits.at);
  }

  /** A new record of the same account takes over an old one's readings. @param {string} harness @param {string} from @param {string} to */
  move(harness, from, to) {
    this.put(moveAccount(this.list(), harness, from, to));
  }

  /** The login was removed: so are its readings. @param {string} harness @param {string} account */
  forget(harness, account) {
    this.put(keepAccounts(this.list(), harness, (id) => id !== account));
    return this.list();
  }
}

/** @type {Map<string, UsageHistory>} */
const opened = new Map();

/** The one history for a data folder, so the pools, the harness and the IPC share it. @param {string} userData */
function usageHistoryFor(userData) {
  const file = path.join(userData, 'usage-history.json');
  let history = opened.get(file);
  if (!history) opened.set(file, (history = new UsageHistory({ file })));
  return history;
}

module.exports = { UsageHistory, usageHistoryFor };
