// Whether a terminal agent is working: from its hooks' word or the Enter that gave it something to do, until it says it is done or waits, or its screen goes still.
'use strict';

/** A working agent redraws its screen (a spinner, a clock) far more often than this. */
const QUIET_MS = 30_000;

/** How often a working terminal's screen is looked at for that. */
const LOOK_MS = 5_000;

/**
 * Agents without hooks say nothing of their turns, Codex only when one ends, and no hook says a turn was interrupted:
 * so what a working agent has in common with every other is that its screen keeps changing.
 * @param {object} o
 * @param {{ setInterval: typeof setInterval, clearInterval: typeof clearInterval }} o.timers
 * @param {() => number} o.now
 * @param {(died: boolean) => void} o.changed `died`: the agent's process went in the middle of a turn
 */
function createTerminalWork({ timers, now, changed }) {
  /** @type {Map<object, { at: number, timer: ReturnType<typeof setInterval> | null }>} */
  const busy = new Map();

  function end(/** @type {object} */ t, died = false) {
    const work = busy.get(t);
    if (!work) return;
    timers.clearInterval(/** @type {any} */ (work.timer));
    busy.delete(t);
    changed(died);
  }

  function begin(/** @type {object} */ t) {
    const before = busy.get(t);
    if (before) {
      before.at = now();
      return;
    }
    const work = { at: now(), timer: /** @type {any} */ (null) };
    busy.set(t, work);
    work.timer = timers.setInterval(() => {
      if (now() - work.at >= QUIET_MS) end(t);
    }, LOOK_MS);
    work.timer.unref?.();
    changed(false);
  }

  return {
    any: () => busy.size > 0,
    busy: (/** @type {object} */ t) => busy.has(t),
    end,
    /** The agent printed. */
    heard(/** @type {object} */ t) {
      const work = busy.get(t);
      if (work) work.at = now();
    },
    /** A hook's status: working starts, done or waiting for the person ends. */
    said(/** @type {object} */ t, /** @type {string} */ status) {
      if (status === 'working') begin(t);
      else end(t);
    },
    /** What the person typed: Enter, or a number picked from a prompt, gives the agent work; Escape takes it back. */
    typed(/** @type {object} */ t, /** @type {string} */ data) {
      if (data === '\x1b') end(t);
      else if (data.includes('\r') || /^[1-9]$/.test(data)) begin(t);
    },
  };
}

module.exports = { createTerminalWork, QUIET_MS, LOOK_MS };
