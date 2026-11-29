// Linux self-update for a user-owned .tar.gz install: unpack the checked .deb's app beside it, swap after quit, restore if it does not start.
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { fs } = require('../platform/ports/fs.cjs');
const { proc } = require('../platform/ports/proc.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { HEALTH_FILE, HELPER_WAIT_S, verifyPackage, helperStage, scratchFolders } = require('./desktopStage.cjs');
const { desktop } = require('../../shared/edition.json');

/**
 * The helper, run by /bin/sh once the app has quit: move the install aside, move the unpacked version into its place,
 * start it and keep it once it confirms it started (desktopStage.cjs confirmStarted). A version that exits or never
 * confirms is stopped, and the previous install is put back and started. Every way out after the app quit starts a version.
 *   install.sh <app pid> <install dir> <unpacked app dir> <executable> <health file> <version> <scratch dir>
 */
const HELPER = `#!/bin/sh
pid=$1 install=$2 staged=$3 exe=$4 health=$5 version=$6 scratch=$7
previous="$install.mopilot-previous"
note() { printf '{"version":"%s","state":"%s"}\\n' "$version" "$1" > "$health"; }
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt ${HELPER_WAIT_S} ] && exit 1; sleep 1
done
rm -rf "$previous"
mv "$install" "$previous" || { "$exe" >/dev/null 2>&1 & exit 1; }
if ! mv "$staged" "$install"; then
  mv "$previous" "$install"; note rolled-back; "$exe" >/dev/null 2>&1 & exit 1
fi
note waiting
"$exe" >/dev/null 2>&1 &
child=$!
i=0
while [ "$i" -lt ${HELPER_WAIT_S} ]; do
  sleep 1
  if grep -q '"state":"started"' "$health" 2>/dev/null; then rm -rf "$previous" "$scratch"; exit 0; fi
  kill -0 "$child" 2>/dev/null || break
  i=$((i + 1))
done
kill "$child" 2>/dev/null; sleep 2; kill -9 "$child" 2>/dev/null
rm -rf "$install" && mv "$previous" "$install"
note rolled-back
rm -rf "$scratch"
"$exe" >/dev/null 2>&1 &
exit 1
`;

const AR_MAGIC = '!<arch>\n';
const AR_HEADER = 60;

/**
 * Where a .deb's data archive is: a .deb is an ar archive of debian-binary, control.tar.* and data.tar.*.
 * @returns {Promise<{ name: string, start: number, size: number }>}
 */
async function debData(file, disk = fs) {
  const handle = await disk.promises.open(file, 'r');
  try {
    const head = Buffer.alloc(AR_HEADER);
    const { size: total } = await handle.stat();
    await handle.read(head, 0, AR_MAGIC.length, 0);
    if (head.toString('latin1', 0, AR_MAGIC.length) !== AR_MAGIC) throw new Error('not an ar archive');
    for (let at = AR_MAGIC.length; at + AR_HEADER <= total; ) {
      await handle.read(head, 0, AR_HEADER, at);
      const name = head.toString('latin1', 0, 16).trim().replace(/\/$/, '');
      const field = head.toString('latin1', 48, 58).trim();
      const size = /^\d+$/.test(field) ? Number(field) : Number.NaN;
      if (head.toString('latin1', 58, 60) !== '`\n' || !Number.isSafeInteger(size)) throw new Error('a damaged member header');
      const start = at + AR_HEADER;
      if (start + size > total) throw new Error('a truncated member');
      if (/^data\.tar(\.\w+)?$/.test(name)) return { name, start, size };
      at = start + size + (size % 2);
    }
    throw new Error('no data archive');
  } finally {
    await handle.close();
  }
}

/** Unpack the .deb's files under `root` with the system tar, which reads its xz, zstd or gzip compression. */
async function unpackDeb(file, root, { disk = fs, run = proc.execFile } = {}) {
  const data = await debData(file, disk).catch((error) => {
    throw new Error(`The downloaded update is not a readable package (${error.message}). Check for updates to try again.`);
  });
  const archive = path.join(path.dirname(root), data.name);
  await pipeline(
    disk.createReadStream(file, { start: data.start, end: data.start + data.size - 1 }),
    disk.createWriteStream(archive, { mode: 0o600 }),
  );
  await disk.promises.mkdir(root, { recursive: true, mode: 0o700 });
  await new Promise((resolve, reject) =>
    run('tar', ['-xf', archive, '-C', root], { timeout: 5 * 60_000 }, (error, _out, err) =>
      error ? reject(new Error(`Could not unpack the update: ${String(err ?? '').trim() || error.message}`)) : resolve(undefined),
    ),
  );
  await disk.promises.rm(archive, { force: true });
}

/** Whether dpkg installed this executable: a .deb install is the package manager's to update. */
function debOwned(exe, disk) {
  try {
    return disk.readFileSync(`/var/lib/dpkg/info/${desktop.debianPackage}.list`, 'utf8').split('\n').includes(exe);
  } catch (error) {
    noteIgnored('read whether dpkg installed MoPilot', error, ['ENOENT', 'EACCES']);
    return false;
  }
}

/**
 * Whether this copy can update itself: the unpacked .tar.gz, in a folder the user owns, that no package manager
 * installed and whose sandbox helper was not made setuid root (an unprivileged swap could not keep it so). A .deb, an
 * AppImage or a locked-down folder keeps the package download in the browser.
 * @param {{ getPath: (name: 'exe' | 'userData') => string }} app
 */
function linuxInstaller(
  app,
  { platform = process.platform, env = process.env, disk = fs, launch = proc.spawn, run = proc.execFile, pid = process.pid } = {},
) {
  if (platform !== 'linux' || env.APPIMAGE) return null;
  const exe = app.getPath('exe');
  if (typeof exe !== 'string' || !path.isAbsolute(exe) || path.basename(exe) !== desktop.linuxExecutable) return null;
  const dir = path.dirname(exe);
  const parent = path.dirname(dir);
  try {
    if (debOwned(exe, disk)) return null;
    disk.accessSync(dir, disk.constants.W_OK);
    disk.accessSync(parent, disk.constants.W_OK);
    const sandbox = disk.statSync(path.join(dir, 'chrome-sandbox'), { throwIfNoEntry: false });
    if (sandbox && sandbox.uid === 0 && sandbox.mode & 0o4000) return null;
  } catch (error) {
    noteIgnored('check if this Linux install can update itself', error, ['EACCES', 'ENOENT', 'EPERM', 'EROFS']);
    return null;
  }
  // beside the install, so the helper's swap is a rename on one file system
  const folders = scratchFolders(path.join(parent, `.${path.basename(dir)}-update`), disk);
  return {
    restartOnly: true,
    /**
     * @param {string} file the downloaded .deb
     * @param {string} version
     * @param {AbortSignal} signal
     * @param {unknown} _lost the stage never stops by itself
     * @param {{ url: string, sha256?: string, size?: number }} update
     */
    async prepare(file, version, signal, _lost, update) {
      signal.throwIfAborted();
      await verifyPackage(file, update, disk);
      signal.throwIfAborted();
      return folders.stage(async (scratch) => {
        const root = path.join(scratch, 'root');
        await unpackDeb(file, root, { disk, run });
        signal.throwIfAborted();
        const staged = path.join(root, 'opt', desktop.name);
        try {
          disk.accessSync(path.join(staged, desktop.linuxExecutable), disk.constants.X_OK);
        } catch {
          throw new Error(`The downloaded update has no ${desktop.name} app. Check for updates to try again.`);
        }
        // the .deb's postinst makes it setuid root; owned by the user that bit only stops Chromium, and a .tar.gz never has it
        const sandbox = path.join(staged, 'chrome-sandbox');
        if (disk.existsSync(sandbox)) await disk.promises.chmod(sandbox, 0o755);
        const helper = path.join(scratch, 'install.sh');
        await disk.promises.writeFile(helper, HELPER, { mode: 0o600 });
        const args = [helper, String(pid), dir, staged, exe, path.join(app.getPath('userData'), HEALTH_FILE), version, scratch];
        return helperStage({ command: '/bin/sh', args, scratch, release: folders.release, launch, disk });
      });
    },
  };
}

module.exports = { linuxInstaller, debData, unpackDeb, HELPER };
