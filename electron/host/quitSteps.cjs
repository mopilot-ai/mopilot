// Runs the steps of a quit one after another so that one that throws (or rejects) never stops the ones after it: a skipped `pool.end` leaves an ssh running past the app. Each failure goes to noteIgnored.
const { noteIgnored } = require('../ignored.cjs');

/** @param {Array<() => unknown>} steps the quit's steps, in order @param {string} [what] named in the ignored note */
function runAll(steps, what = 'a step of the quit') {
  for (const step of steps) {
    try {
      const out = /** @type {any} */ (step());
      if (out && typeof out.then === 'function') out.then(undefined, (/** @type {unknown} */ error) => noteIgnored(what, error));
    } catch (error) {
      noteIgnored(what, error);
    }
  }
}

/** The app's `will-quit`: every step runs whatever one does, so a step that throws never skips `machines.dispose`, which ends the ssh tunnels. @param {{ once?: (event: 'will-quit', fn: () => void) => unknown } | undefined} app @param {Array<() => unknown>} steps */
const onWillQuit = (app, steps) => app?.once?.('will-quit', () => runAll(steps, 'a step of will-quit'));

module.exports = { runAll, onWillQuit };
