// How far an import of outside sessions' usage is (backfill.cjs), kept in main so a page that comes back still shows it, and told
// to the windows at most once a second.
const TELL_MS = 1000;

/**
 * @typedef {{ running: boolean, done: number, total: number, result?: unknown, failed?: true }} ImportStatus `done` of `total`
 *   session files are read or unchanged; `result` is what the last run returned
 */

class ImportProgress {
  constructor() {
    /** @type {ImportStatus} */
    this.now = { running: false, done: 0, total: 0 };
    /** @type {((status: ImportStatus) => void) | undefined} */
    this.tell = undefined;
    this.toldAt = Number.NEGATIVE_INFINITY;
    /** @type {ReturnType<typeof setTimeout> | null} a telling waiting for its second */
    this.timer = null;
  }

  status() {
    return { ...this.now };
  }

  start() {
    this.now = { running: true, done: 0, total: 0 };
    this.send();
  }

  /** @param {number} done @param {number} total */
  at(done, total) {
    this.now = { running: true, done, total };
    this.send();
  }

  /** @param {Pick<ImportStatus, 'result' | 'failed'>} how */
  end(how) {
    this.now = { running: false, done: this.now.done, total: this.now.total, ...how };
    this.send();
  }

  send() {
    if (this.timer) return;
    const wait = this.toldAt + TELL_MS - Date.now();
    const go = () => {
      this.timer = null;
      this.toldAt = Date.now();
      this.tell?.(this.status());
    };
    if (wait <= 0) return go();
    this.timer = setTimeout(go, wait);
    this.timer.unref?.();
  }
}

module.exports = { ImportProgress };
