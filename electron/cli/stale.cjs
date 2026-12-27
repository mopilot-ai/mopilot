// Removes the `mpcli-*` folders an earlier run of the command line's endpoint left in the temporary folder (a crash or a kill skips the cleanup): only a folder this user owns, named like one, whose owner process is gone.
const { fs } = require('../platform/ports/fs.cjs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');

const NAME = /^mpcli-[A-Za-z0-9]{6}$/;
/** A folder with no owner file this young may be another MoPilot's that is just making it: left alone. */
const YOUNG_MS = 60_000;

/** This user's id (none on Windows). */
const ownUid = (/** @type {{ getuid?: () => number }} */ proc = process) => proc.getuid?.() ?? null;

/** Whether process `pid` runs (one that exists but isn't ours to signal runs). */
function pidAlive(/** @type {number} */ pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM';
  }
}

/** Whether something still listens on `file` (a folder from before it recorded its owner is judged by this). */
function listening(/** @type {string} */ file, connect = net.connect) {
  return new Promise((resolve) => {
    const socket = connect(file);
    const done = (/** @type {boolean} */ yes) => {
      socket.destroy();
      resolve(yes);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(1000, () => done(true));
  });
}

/**
 * @param {{ tmpdir?: string, alive?: (pid: number) => boolean, listens?: (file: string) => Promise<unknown>, uid?: number | null, self?: number, now?: () => number }} [o]
 * @returns {Promise<string[]>} the folders removed
 */
async function sweepStaleSockets({
  tmpdir = os.tmpdir(),
  alive = pidAlive,
  listens = listening,
  uid = ownUid(),
  self = process.pid,
  now = Date.now,
} = {}) {
  /** @type {string[]} */
  const removed = [];
  let names;
  try {
    names = fs.readdirSync(tmpdir).filter((n) => NAME.test(n));
  } catch (error) {
    noteIgnored('list the command line sockets left over', error);
    return removed;
  }
  for (const name of names) {
    const dir = path.join(tmpdir, name);
    try {
      const stat = fs.lstatSync(dir);
      // a real folder of this user's: never a link, never another user's
      if (!stat.isDirectory() || stat.isSymbolicLink() || (uid !== null && stat.uid !== uid)) continue;
      let owner = NaN;
      try {
        owner = Number.parseInt(String(fs.readFileSync(path.join(dir, 'owner'), 'utf8')).trim(), 10);
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
      }
      const owned = Number.isInteger(owner) && owner > 0;
      // no owner file: another edition's endpoint that is just creating its folder has neither it nor an answering socket yet
      if (!owned && now() - stat.mtimeMs < YOUNG_MS) continue;
      const gone = owned ? owner !== self && !alive(owner) : !(await listens(path.join(dir, 's.sock')));
      if (!gone) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch (error) {
      noteIgnored('remove a command line socket folder left over', error);
    }
  }
  return removed;
}

module.exports = { sweepStaleSockets, ownUid, pidAlive, NAME, YOUNG_MS };
