// A Windows or Linux update staged for its helper: the checked package, the detached swap at restart, and the started check.
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { fs } = require('../platform/ports/fs.cjs');
const { proc } = require('../platform/ports/proc.cjs');
const { writePrivate } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { parseJsonRecord } = require('../../shared/jsonRecord.mjs');

/** Where the helper and the new version agree that the new version started (userData). */
const HEALTH_FILE = 'update-health.json';
/** How long the helper waits for the old app to quit, and for the new version to start (both scripts). */
const HELPER_WAIT_S = 120;

/** Whether a downloaded file is the exact package the release registered: its SHA-256 and size. */
async function packageMatches(file, { sha256, size }, disk = fs) {
  const hash = createHash('sha256');
  let read = 0;
  for await (const bytes of disk.createReadStream(file)) {
    read += bytes.length;
    hash.update(bytes);
  }
  return read === size && hash.digest('hex') === sha256;
}

/**
 * Refuse a package the feed gives no checksum for, or one that differs from it: the helper runs what it is handed
 * outside the app, so nothing unchecked reaches it.
 * @param {string} file
 * @param {{ url: string, sha256?: unknown, size?: unknown }} update
 */
async function verifyPackage(file, update, disk = fs) {
  if (typeof update.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(update.sha256) || !Number.isSafeInteger(update.size))
    // a feed that names none (an older server) is offered the package instead (windows.cjs offerPackage)
    throw Object.assign(
      new Error(`The update feed did not name the package's checksum, so it cannot be installed here. Download it from ${update.url}`),
      {
        offerPackage: true,
      },
    );
  if (!(await packageMatches(file, /** @type {{ sha256: string, size: number }} */ (update), disk)))
    throw new Error('The downloaded update did not match its published checksum. Check for updates to try again.');
}

/**
 * A staged update the helper applies once the app quits. Its commit starts the helper detached (it outlives the app),
 * and only a restart commits: a plain Quit leaves the installed version alone, since only a launch can show that the new
 * version starts. A cancelled stage removes its scratch folder and gives it up (`release`).
 * @param {{ command: string, args: string[], scratch: string, release?: (dir: string) => void, launch?: typeof proc.spawn, disk?: typeof fs }} o
 */
function helperStage({ command, args, scratch, release = () => undefined, launch = proc.spawn, disk = fs }) {
  let retired = false;
  return {
    ready: () => !retired,
    /** @param {boolean} restart */
    async commit(restart) {
      if (retired || !restart) throw new Error('The prepared update is no longer available. Check for updates to try again.');
      retired = true;
      // from outside the install, which it moves
      const child = launch(command, args, { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
    },
    cancel() {
      if (retired) return;
      retired = true;
      release(scratch);
      disk.promises.rm(scratch, { recursive: true, force: true }).catch((error) => noteIgnored('remove a retired update', error));
    },
  };
}

/**
 * Each staged update's own scratch folder under `base`. A newer stage is prepared while the one it replaces still
 * holds its files (and keeps them if the newer one fails), so a folder goes only once no live stage holds it: at its
 * stage's cancel, or as a leftover of an earlier run when the next stage is prepared.
 */
function scratchFolders(base, disk = fs) {
  const live = new Set();
  const remove = (dir) => disk.promises.rm(dir, { recursive: true, force: true });
  return {
    /**
     * Build a stage in a new folder; a build that fails removes it.
     * @template T
     * @param {(dir: string) => Promise<T>} build
     * @returns {Promise<T>}
     */
    async stage(build) {
      await disk.promises.mkdir(base, { recursive: true, mode: 0o700 });
      // a leftover that cannot go yet (a file still open) is tried again at the next stage, and blocks nothing
      for (const name of await disk.promises.readdir(base))
        if (!live.has(path.join(base, name)))
          await remove(path.join(base, name)).catch((e) => noteIgnored('remove an earlier update stage', e));
      const dir = path.join(base, randomUUID());
      await disk.promises.mkdir(dir, { mode: 0o700 });
      live.add(dir);
      try {
        return await build(dir);
      } catch (error) {
        live.delete(dir);
        await remove(dir).catch((e) => noteIgnored('remove a failed update stage', e));
        throw error;
      }
    },
    /** @param {string} dir */
    release: (dir) => live.delete(dir),
  };
}

/**
 * At startup: the version the helper is waiting for says it started, so the helper keeps it. A version the helper
 * rolled back is returned, and its record kept until another install, so scheduled checks do not stage it again (the
 * activation record reports the failure; Check for updates still tries it). Any other record is finished with.
 * @param {string} userData
 * @param {string} version the running version
 * @returns {string | null} the version rolled back from, if any
 */
function confirmStarted(userData, version, disk = fs) {
  const file = path.join(userData, HEALTH_FILE);
  try {
    const parsed = parseJsonRecord(disk.readFileSync(file, 'utf8'));
    const record = parsed.ok ? parsed.record : {};
    if (record.state === 'rolled-back' && typeof record.version === 'string' && record.version !== version) return record.version;
    if (record.version === version && record.state === 'waiting') writePrivate(file, JSON.stringify({ version, state: 'started' }), disk);
    else disk.rmSync(file, { force: true });
  } catch (error) {
    noteIgnored('confirm that the updated version started', error, ['ENOENT']);
  }
  return null;
}

module.exports = { HEALTH_FILE, HELPER_WAIT_S, packageMatches, verifyPackage, helperStage, scratchFolders, confirmStarted };
