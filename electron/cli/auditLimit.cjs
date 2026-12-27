// Keeps connections that refuse to say hello from filling the command line's audit log: refusals of one kind are written once per window with a count.
/** One line per kind per this long. */
const WINDOW_MS = 10_000;

/**
 * @param {{ write: (entry: Record<string, unknown>) => void, windowMs?: number, setTimer?: (fn: () => void, ms: number) => { unref?: () => void } & object, clearTimer?: (t: any) => void }} o
 */
function auditLimiter({ write, windowMs = WINDOW_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  /** @type {Map<string, { more: number, entry: Record<string, unknown>, timer: any }>} */
  const open = new Map();
  /** The window of `key` ended: what it held back is written once, with its count, and a quiet window closes the kind. */
  const close = (/** @type {string} */ key) => {
    const w = open.get(key);
    if (!w) return;
    if (w.more > 0) {
      write({ ...w.entry, count: w.more, repeated: true });
      w.more = 0;
      w.timer = setTimer(() => close(key), windowMs);
      w.timer.unref?.();
    } else open.delete(key);
  };
  return {
    /** Writes `entry` now when its kind is quiet; otherwise counts it for the end of the window. */
    note(/** @type {string} */ key, /** @type {Record<string, unknown>} */ entry) {
      const w = open.get(key);
      if (w) return void w.more++;
      write({ ...entry, count: 1 });
      const timer = setTimer(() => close(key), windowMs);
      timer.unref?.();
      open.set(key, { more: 0, entry, timer });
    },
    /** Writes what is held back and stops the timers (the endpoint closed). */
    flush() {
      for (const [key, w] of open) {
        clearTimer(w.timer);
        if (w.more > 0) write({ ...w.entry, count: w.more, repeated: true });
        open.delete(key);
      }
    },
  };
}

module.exports = { auditLimiter, WINDOW_MS };
