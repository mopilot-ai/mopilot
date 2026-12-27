// The programs that must not outlive this process: each is ended at its exit event, however it leaves, and one started after that event at once.
const { spawnSync } = require('node:child_process');
const { noteIgnored } = require('../ignored.cjs');

/** Whether the exit event has come. */
let over = false;
/** How to end each program still running. @type {Set<() => unknown>} */
const ends = new Set();

/** @param {() => unknown} end */
function endNow(end) {
  ends.delete(end);
  try {
    end();
  } catch (error) {
    noteIgnored('end a program as the process ends', error);
  }
}

/** The exit event: every program still running is ended, and nothing is waited on. `false` opens it again, for tests. */
function processEnds(is = true) {
  over = is;
  if (is) for (const end of ends) endNow(end);
}

/**
 * Ends a program with this process: `end` runs, synchronously, at the exit event, unless the returned function took it back
 * because the program ended by itself. That event is not the last code to run: Electron's main loop turns for some tens of
 * milliseconds more, and a request under way can start a program in them that nobody is left to end (a machine's ssh, in
 * about one leave out of four, #6463). So from the event on `end` runs at once.
 * @param {() => unknown} end
 */
function endsWithProcess(end) {
  if (over) endNow(end);
  else ends.add(end);
  return () => void ends.delete(end);
}

// listened to as this file loads, not at the first program: one that is the first and starts after the event would find nobody who saw it
process.once('exit', () => processEnds());

/**
 * Ends a program with its whole group at once and waits for nothing, as the exit event needs (Windows has no groups: taskkill takes the tree).
 * @param {number} pid @param {NodeJS.Platform} platform @param {typeof spawnSync} [sync]
 */
function killGroup(pid, platform, sync = spawnSync) {
  try {
    if (platform === 'win32') sync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // already gone: ESRCH is the normal answer
    noteIgnored('end a program and what it started', error, ['ESRCH']);
  }
}

module.exports = { endsWithProcess, processEnds, killGroup };
