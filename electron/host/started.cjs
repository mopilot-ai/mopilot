// The short-lived programs Host starts and waits on (a Bonjour browse, `ssh -G`, an install step over ssh, ssh-keygen): each is stopped when the app quits, and killed when the process exits with some still there (`app.exit` at the quit deadline skips the quit), so none outlives it; only a crash of the app itself, which runs no code, can leave one. The SSH tunnels and port forwards are tracked here too. A browse never ends by itself, and an orphan keeps the pipes it inherited open.
const { endsWithProcess } = require('../platform/endsWithProcess.cjs');

/** @typedef {{ kill: (signal?: NodeJS.Signals) => unknown, once: (event: 'close' | 'exit', fn: () => void) => unknown }} Started */

/** @type {Set<Started>} */
const running = new Set();

/** Follows `child` until it ends; returns it. @template {Started} T @param {T} child @returns {T} */
function track(child) {
  running.add(child);
  // `will-quit` never runs when the quit deadline ends the app with `app.exit`: an ssh left running then outlives the app for as long as its connection holds. One that ignored `stopAll` is killed then too
  const forget = endsWithProcess(() => child.kill('SIGKILL'));
  const done = () => {
    running.delete(child);
    forget();
  };
  child.once('close', done);
  child.once('exit', done);
  return child;
}

/** Stops every program still running (the app is quitting). */
function stopAll() {
  for (const child of running) child.kill('SIGTERM');
  running.clear();
}

/** How many are still running (for tests). */
const count = () => running.size;

module.exports = { track, stopAll, count };
