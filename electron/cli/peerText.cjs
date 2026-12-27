// What the command line's question says of who asks: the programs the connection came from, each by the file it runs (its full path where the name alone could mislead, with nothing in it that can fake a line or hide the rest), and the folder the command runs in.
const { fs } = require('../platform/ports/fs.cjs');
const { proc } = require('../platform/ports/proc.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { HIDDEN } = require('../../shared/runsOn.mjs');

/** Folders of the system: a program there is named by its file name alone. */
const SYSTEM = /^(?:\/System\/|\/bin\/|\/sbin\/|\/usr\/(?:bin|sbin|libexec)\/)/;
/** Homebrew's own prefix: the one place a folder the user can write to is still named by its path alone. */
const HOMEBREW = /^(?:\/opt\/homebrew\/|\/home\/linuxbrew\/\.linuxbrew\/|\/usr\/local\/(?:Cellar|Homebrew|opt)\/)/;
/** The longest a path is shown: longer ones are cut in the middle, so the question's last lines always show. */
const MAX_PATH = 60;

/** `text` with control, format and line characters taken out, cut in the middle when it is long. @param {string} text */
function shown(text) {
  const chars = Array.from(text.replace(HIDDEN, ' ').trim());
  if (chars.length <= MAX_PATH) return chars.join('');
  const keep = MAX_PATH - 1;
  const head = chars.slice(0, Math.ceil(keep / 2)).join('');
  const tail = chars.slice(chars.length - Math.floor(keep / 2)).join('');
  return head + '…' + tail;
}

/** Whether this user can write into `dir`: where it can't be told, it counts as writable. @param {string} dir */
function writableHere(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code !== 'EACCES' && /** @type {NodeJS.ErrnoException} */ (error).code !== 'EPERM';
  }
}

/**
 * One process as the question names it. `file` is the program it runs (null when it can't be read).
 * @param {number} pid @param {unknown} file @param {(dir: string) => boolean} [writable]
 */
function nameProcess(pid, file, writable = writableHere) {
  if (typeof file !== 'string' || !file) return `process ${pid}`;
  const base = shown(file.replace(/^.*[\\/]/, ''));
  if (SYSTEM.test(file)) return `${base} (${pid})`;
  const dir = file.slice(0, Math.max(0, file.lastIndexOf('/')));
  // a program in a folder the user (or an agent running as the user) can write to can be anyone's: its path says which program it is
  if (HOMEBREW.test(file) || !writable(dir || '/')) return `${shown(file)} (${pid})`;
  return `${shown(file)} (${pid}, in a folder you can write to)`;
}

/**
 * The processes a connection came from, nearest first, at most five.
 * @param {number[]} chain @param {(pid: number) => Promise<unknown>} executable @param {(dir: string) => boolean} [writable]
 */
async function describePeer(chain, executable, writable = writableHere) {
  const names = await Promise.all(
    chain.slice(0, 5).map(async (pid) => {
      // a file that can't be read is named by its pid in the question
      const file = await executable(pid).catch((error) => (noteIgnored('name a process for the command line question', error), null));
      return nameProcess(pid, file, writable);
    }),
  );
  return names.length ? names.join(' ← ') : 'a process MoPilot can’t name';
}

/**
 * The folder process `pid` runs in, read by the system (never what the client says of itself); null when it can't be read.
 * @param {number} pid @param {{ platform?: NodeJS.Platform, run?: (file: string, args: string[]) => Promise<string>, readlink?: (p: string) => string }} [o]
 * @returns {Promise<string | null>}
 */
async function folderOf(
  pid,
  {
    platform = process.platform,
    run = (file, args) =>
      new Promise((resolve, reject) => proc.execFile(file, args, { timeout: 2000 }, (e, out) => (e ? reject(e) : resolve(out)))),
    readlink = (p) => fs.readlinkSync(p),
  } = {},
) {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    /** @type {string | null} */
    let folder = null;
    if (platform === 'linux') folder = readlink(`/proc/${pid}/cwd`);
    else if (platform === 'darwin')
      folder = /^n(.+)$/m.exec(await run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']))?.[1] ?? null;
    return folder === null ? null : shown(folder) || null;
  } catch (error) {
    noteIgnored('read the folder a command line runs in', error);
  }
  return null;
}

module.exports = { describePeer, folderOf, nameProcess, shown, MAX_PATH };
