// What the worktree cleanup rules ask this computer: the folder each running process works in, and whether the battery is too low. Each says "can't tell" when it can't.
const fs = require('node:fs/promises');
const childProcess = require('node:child_process');
const { noteIgnored } = require('../ignored.cjs');

/** The battery share under which nothing is removed while unplugged. */
const LOW_PERCENT = 20;

/** Without a UTF-8 locale (an app opened from the Finder has none) lsof writes a folder's other letters as \xNN. */
const UTF8 = 'en_US.UTF-8';

/** A path as it is on disk: lsof doubles a backslash and escapes the bytes it can't print. @param {string} text */
function unescaped(text) {
  const byte = { '\\': 92, b: 8, f: 12, n: 10, r: 13, t: 9 };
  const parts = text.split(/\\(x[0-9a-f]{2}|[\\bfnrt])/);
  return Buffer.concat(
    parts.map((p, i) => (i % 2 ? Buffer.from([p.length > 1 ? Number.parseInt(p.slice(1), 16) : byte[p]]) : Buffer.from(p))),
  ).toString();
}

/** A command's output, whatever its exit code (lsof exits 1 when one process has nothing to list). */
const output = (/** @type {string} */ file, /** @type {string[]} */ args) =>
  new Promise((resolve) => {
    const env = { ...process.env, LC_ALL: UTF8 };
    childProcess.execFile(file, args, { env, timeout: 30_000, maxBuffer: 32 * 1024 * 1024 }, (_e, stdout) => resolve(String(stdout)));
  });

/**
 * The working folder of every process this account can see, or null when they can't be read (Windows among them). A
 * reading that misses this very process is not one to go by.
 * @returns {Promise<string[] | null>}
 */
async function processFolders({ platform = process.platform, run = output, io = fs, pid = process.pid } = {}) {
  if (platform === 'darwin') {
    const text = await run('/usr/sbin/lsof', ['-w', '-d', 'cwd', '-Fpn']);
    const lines = text.split('\n');
    if (!lines.includes(`p${pid}`)) return null;
    return lines.filter((l) => l.startsWith('n/')).map((l) => unescaped(l.slice(1)));
  }
  if (platform !== 'linux') return null;
  try {
    const pids = (await io.readdir('/proc')).filter((n) => /^\d+$/.test(n));
    const found = await Promise.all(
      pids.map((n) =>
        io.readlink(`/proc/${n}/cwd`).then(
          (cwd) => ({ n, cwd }),
          // another account's process, or one that just ended
          () => null,
        ),
      ),
    );
    return found.some((f) => f?.n === String(pid)) ? found.flatMap((f) => (f ? [f.cwd] : [])) : null;
  } catch (error) {
    noteIgnored('read where processes work', error);
    return null;
  }
}

/**
 * Whether removing is off for the battery: unplugged and under 20 percent, or unplugged with no readable level.
 * @param {() => boolean} onBattery
 */
async function batteryLow(onBattery, { platform = process.platform, run = output, io = fs } = {}) {
  if (!onBattery()) return false;
  let percent = NaN;
  if (platform === 'darwin') percent = Number(/(\d+)%/.exec(await run('/usr/bin/pmset', ['-g', 'batt']))?.[1] ?? NaN);
  else if (platform === 'linux')
    try {
      percent = Number((await io.readFile('/sys/class/power_supply/BAT0/capacity', 'utf8')).trim() || NaN);
    } catch (error) {
      noteIgnored('read the battery level', error);
    }
  return !(percent >= LOW_PERCENT);
}

module.exports = { processFolders, batteryLow, LOW_PERCENT };
