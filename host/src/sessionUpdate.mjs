// Taking an update over a paired session (#6151, `host.update*`), for a machine this Host's owner reaches only through the relay: nothing is taken unless MoPilot's release signature AND the paired app's manifest for this Host both verify over the same archive, checked before one byte is kept and again at commit; the archive arrives in resumable chunks under the data dir, and the commit runs this Host's own `mopilot-host update`; an offer that gives `expect` (feature `selfUpdateIf`) is taken only while this Host is still the one the app saw. Off until `mopilot-host relay-update on` keeps its marker file.
import { spawn } from 'node:child_process';
import nodeCrypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreBuildHere } from '../../shared/host/coreBuild.mjs';
import { SESSION_ARCHIVE, UPDATE_CHUNK_BYTES } from '../../shared/host/selfUpdate.mjs';
import { checkRelease, MAX_RELEASE_VALIDITY_MS, RELEASE_FORMAT } from '../../shared/host/releaseManifest.mjs';
import { releaseKeysInUse } from '../../shared/host/releaseKeys.mjs';
import { checkManifest } from '../../shared/host/updateSignature.mjs';
import { createPairing } from './pairing.mjs';
import { hostAppVersion, hostBuildId, hostPackaged, hostReleaseSeq } from './hostRelease.mjs';
import { compareVersions } from '../../shared/semver.mjs';
import { HostRefusal } from './hostFs.mjs';
import { floorStill, readFloor, UPDATE_DEFERRED_EXIT, updateFacts, updateKeysOf, updatePaths } from './update.mjs';

/** How long an upload nobody adds to keeps another one out. */
export const IDLE_UPLOAD_MS = 15 * 60 * 1000;
/** How long the verification and unpacking of a committed update may take. */
const COMMIT_MS = 3 * 60 * 1000;
const MAX_ERROR = 4096;
/** How long the commit's answer is given to reach the app before an idle Host restarts: over the relay it leaves this process after it is written. */
export const REPLY_MS = 3000;

const markerOf = (/** @type {string} */ configDir) => path.join(configDir, 'relay-update');

/** Whether the machine's owner lets a paired app update this Host over its session. @param {string} configDir */
export const sessionUpdateOn = (configDir) => fs.existsSync(markerOf(configDir));

/** Turns it on or off; the serving Host reads the marker at each request, so nothing restarts. @param {string} configDir @param {boolean} on */
export function setSessionUpdate(configDir, on) {
  if (!on) return fs.rmSync(markerOf(configDir), { force: true });
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(markerOf(configDir), 'on\n', { mode: 0o600 });
}

/**
 * Runs this version's own `update` on a manifest file, without asking for the restart (the caller does, after it has answered): `{ code, error }`, the error its last line.
 * With `expectFloor` the update is taken only if no other was taken since that floor (`UPDATE_DEFERRED_EXIT` otherwise), checked under the trust lock.
 * @param {{ dataDir: string, manifest: string, env: NodeJS.ProcessEnv, expectFloor?: number, spawnFn?: typeof spawn, timeoutMs?: number, bin?: string }} o
 * @returns {Promise<{ code: number, error: string }>}
 */
export function runUpdateCli({
  dataDir,
  manifest,
  env,
  expectFloor,
  spawnFn = spawn,
  timeoutMs = COMMIT_MS,
  bin = fileURLToPath(new URL('../bin/mopilot-host.mjs', import.meta.url)),
}) {
  return new Promise((resolve) => {
    let said = '';
    const expecting = expectFloor === undefined ? [] : ['--expect-floor', String(expectFloor)];
    const child = spawnFn(process.execPath, [bin, 'update', '--manifest', manifest, '--no-restart', ...expecting, '--data-dir', dataDir], {
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    timer.unref?.();
    child.stderr?.on('data', (chunk) => (said = `${said}${chunk}`.slice(-MAX_ERROR)));
    /** @param {number} code @param {string} error */
    const done = (code, error) => {
      clearTimeout(timer);
      resolve({ code, error });
    };
    child.on('error', (e) => done(1, e.message));
    child.on('close', (code, signal) => {
      const line = said.trim().replace(/^[\s\S]*\n/, '');
      done(code ?? 1, line || (signal ? 'Checking the update took too long.' : ''));
    });
  });
}

/** What a failed write is told as. @param {unknown} e */
const writeFailure = (e) =>
  new HostRefusal(
    'update_refused',
    /** @type {any} */ (e)?.code === 'ENOSPC'
      ? 'This machine is out of disk space.'
      : `This machine could not keep the update (${/** @type {any} */ (e)?.code ?? 'write failed'}).`,
  );

/**
 * @param {object} o
 * @param {{ dataDir: string, configDir: string }} o.paths
 * @param {{ restarting: boolean, isIdle: () => boolean, request: () => unknown }} o.updater the Host's own restart (update.mjs)
 * @param {(manifestFile: string, expectFloor?: number) => Promise<{ code: number, error: string }>} o.commit verifies, stages and keeps the update the file names; with `expectFloor`, only if no other update was taken since that floor (`UPDATE_DEFERRED_EXIT` otherwise)
 * @param {() => number} [o.now]
 * @param {() => string} [o.build] this machine's core build
 * @param {readonly import('../../shared/host/releaseKeys.mjs').ReleaseKey[]} [o.releaseKeys] keys a test names; a production Host ignores them and trusts its baked ones. With none nothing is taken
 * @param {boolean} [o.production] whether this Host was unpacked from a build
 * @param {string} [o.running] the MoPilot version of the Host running here; '' when it records none, and such a Host takes nothing this way
 * @param {string} [o.runningBuild] the build id of the Host running here ('' for none), as `status.build` reports it
 * @param {number} [o.runningSeq] the sequence of the release this Host belongs to (0: none recorded): nothing older is taken from then on
 * @param {(fn: () => void) => void} [o.later] runs the restart once the answer has had time to arrive
 */
export function createSessionUpdate({
  paths,
  updater,
  commit,
  now = Date.now,
  build = coreBuildHere,
  releaseKeys: injected,
  production = hostPackaged,
  later = (fn) => void setTimeout(fn, REPLY_MS).unref(),
  running = hostAppVersion,
  runningBuild = hostBuildId,
  runningSeq = hostReleaseSeq,
}) {
  const dir = path.join(updatePaths(paths.dataDir).root, 'incoming');
  const partOf = (/** @type {string} */ id) => path.join(dir, `${id}.part`);
  const releaseFloorFile = path.join(updatePaths(paths.dataDir).root, 'release-floor.json');
  const releaseFloor = () => {
    try {
      return Number(JSON.parse(fs.readFileSync(releaseFloorFile, 'utf8')).seq) || 0;
    } catch {
      return 0;
    }
  };
  /** Keeps `seq` as the oldest release still taken, when it is newer than the one kept. @param {number} seq */
  const raiseFloor = (seq) => {
    if (seq <= releaseFloor()) return;
    fs.mkdirSync(path.dirname(releaseFloorFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(releaseFloorFile, JSON.stringify({ seq }), { mode: 0o600 });
  };
  // the release running here sets the floor however it got here: an ssh install, install.sh, Homebrew or an update
  raiseFloor(runningSeq);
  const releaseKeys = releaseKeysInUse({ production, injected });
  /** @typedef {{ seq: number, build: string, appVersion: string }} Expect what the app saw of this Host when it chose to update it (`selfUpdateIf`) */
  /** @typedef {{ manifest: string, release: string, releaseSignature: string, size: number, expect?: Expect }} Offer */
  /** The upload under way. @type {(Offer & { id: string, touched: number, committing: boolean, releaseSeq: number }) | null} */
  let current = null;

  const sizeOf = (/** @type {string} */ id) => {
    try {
      return fs.statSync(partOf(id)).size;
    } catch {
      return 0;
    }
  };
  const allow = () => {
    if (!sessionUpdateOn(paths.configDir))
      throw new HostRefusal('update_off', 'Updating over the relay is off on this machine. Run `mopilot-host relay-update on` there.');
  };
  /** The upload `id` names, still under way and not being committed. @param {string} id */
  const uploadOf = (id) => {
    allow();
    if (!current || current.id !== id) throw new HostRefusal('update_gone', 'That upload is no longer there. Try again.');
    if (current.committing) throw new HostRefusal('update_busy', 'This machine is already checking an update.');
    return current;
  };
  const clear = () => {
    current = null;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  /** Refuses, taking nothing, once this Host is not the one the app saw: another update was taken or staged, or another version runs. @param {Expect | undefined} expect */
  const stillAsSeen = (expect) => {
    if (!expect) return;
    if (!floorStill(paths.dataDir, expect.seq) || runningBuild !== expect.build || running !== expect.appVersion)
      throw new HostRefusal('update_deferred', 'This Host changed since the update was planned; nothing was taken.');
  };

  /**
   * The archive an offer names, once both signatures hold: the paired app's manifest for this Host, and MoPilot's release of this version for this machine's build, naming the same bytes. Throws the refusal otherwise.
   * @param {Offer} p
   */
  const judge = ({ manifest, release, releaseSignature, size }) => {
    const no = (/** @type {string} */ message) => new HostRefusal('update_refused', message);
    /** @type {Record<string, any>} */
    let parsed;
    try {
      parsed = JSON.parse(manifest);
      if (!parsed || typeof parsed !== 'object') throw new Error('shape');
    } catch {
      throw no('The update manifest cannot be read; nothing was taken.');
    }
    const verdict = checkManifest(parsed, {
      keys: updateKeysOf(paths.configDir).entries(),
      hostId: createPairing({ configDir: paths.configDir }).hostId(),
      now: now(),
      floor: readFloor(paths.dataDir),
    });
    if (!verdict.ok) throw no(verdict.message);
    // the signature covers `url`: anything but the file sent beside it would have this Host fetch or read something else
    if (parsed.url !== SESSION_ARCHIVE) throw no('The update manifest does not name the archive sent with it; nothing was taken.');
    if (releaseKeys.length === 0) throw no('This Host has no MoPilot release key, so it takes no update over the relay.');
    // the paired app says this update is for this Host; only the release signature says its code is MoPilot's
    const released = checkRelease(nodeCrypto, Buffer.from(release), releaseSignature, {
      keys: [...releaseKeys],
      now: now(),
      build: build(),
      floor: releaseFloor(),
      maxValidity: MAX_RELEASE_VALIDITY_MS,
      format: RELEASE_FORMAT,
    });
    if (!released.ok) throw no(released.message);
    // with no version to compare against, an older release could not be told from a newer one
    if (!running)
      throw no(
        'This Host does not record which MoPilot version it runs, so it takes no update over the relay. Run the Add by command line on it once.',
      );
    if (compareVersions(released.version, running) < 0)
      throw no(`That release (${released.version}) is older than the Host running here (${running}); nothing was taken.`);
    if (released.sha256 !== parsed.sha256 || released.size !== size || released.version !== parsed.version)
      throw no('The update is not the archive MoPilot released; nothing was taken.');
    return { id: released.sha256, releaseSeq: released.seq };
  };

  return {
    /** What the app needs to make an update for this machine, and whether it may send one. */
    info() {
      const { pendingUpdate } = updateFacts(paths);
      return {
        allowed: sessionUpdateOn(paths.configDir),
        release: releaseKeys.length > 0,
        build: build(),
        floor: readFloor(paths.dataDir),
        ...(pendingUpdate && { pendingUpdate }),
      };
    },
    /** Takes an offer this Host would take, and says from which byte of its archive to go on. @param {Offer} p */
    begin(p) {
      const { size } = p;
      allow();
      if (updater.restarting) throw new HostRefusal('update_busy', 'The Host is restarting for an update.');
      // first: an update taken meanwhile is newer than this manifest, and judging it would call a deferral a refusal
      stillAsSeen(p.expect);
      const { id, releaseSeq } = judge(p);
      if (current?.committing) throw new HostRefusal('update_busy', 'This machine is already checking an update.');
      if (current && current.id !== id && now() - current.touched < IDLE_UPLOAD_MS)
        throw new HostRefusal('update_busy', 'Another update is being sent to this machine. Try again in a few minutes.');
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        for (const name of fs.readdirSync(dir))
          if (name !== `${id}.part`) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
        if (sizeOf(id) > size) fs.rmSync(partOf(id), { force: true });
        if (!fs.existsSync(partOf(id))) fs.writeFileSync(partOf(id), '', { mode: 0o600 });
      } catch (e) {
        throw writeFailure(e);
      }
      current = { ...p, id, releaseSeq, touched: now(), committing: false };
      return { uploadId: id, offset: sizeOf(id) };
    },
    /** Keeps one chunk; one that is not the next is not kept, and the answer says where to go on. @param {{ uploadId: string, offset: number, data: string }} p */
    chunk({ uploadId, offset, data }) {
      const upload = uploadOf(uploadId);
      const have = sizeOf(uploadId);
      upload.touched = now();
      if (offset !== have) return { offset: have };
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length > UPDATE_CHUNK_BYTES || have + bytes.length > upload.size)
        throw new HostRefusal('update_refused', 'The update is larger than it said.');
      try {
        fs.appendFileSync(partOf(uploadId), bytes);
      } catch (e) {
        throw writeFailure(e);
      }
      return { offset: have + bytes.length };
    },
    /** Verifies and stages what arrived, answers how the restart stands, then asks for it; it waits until the Host is idle. @param {{ uploadId: string }} p */
    async commit({ uploadId }) {
      const upload = uploadOf(uploadId);
      if (sizeOf(uploadId) !== upload.size) throw new HostRefusal('update_incomplete', 'Not all of the update arrived. Try again.');
      // keys, expiry and floors may have changed while the archive arrived
      try {
        stillAsSeen(upload.expect);
        judge(upload);
      } catch (e) {
        // what arrived is kept: a manifest signed anew for the same archive goes on from here instead of sending it all again
        current = null;
        throw e;
      }
      upload.committing = true;
      const manifestFile = path.join(dir, 'manifest.json');
      try {
        try {
          fs.renameSync(partOf(uploadId), path.join(dir, SESSION_ARCHIVE));
          fs.writeFileSync(manifestFile, upload.manifest, { mode: 0o600 });
        } catch (e) {
          throw writeFailure(e);
        }
        const done = await commit(manifestFile, upload.expect?.seq);
        if (upload.expect && done.code === UPDATE_DEFERRED_EXIT)
          throw new HostRefusal('update_deferred', done.error || 'This Host took another update first; nothing was taken.');
        if (done.code !== 0) throw new HostRefusal('update_refused', done.error || 'This machine did not take the update.');
        // no older release is taken this way from now on, whoever signs a new manifest for it
        raiseFloor(upload.releaseSeq);
      } finally {
        clear();
      }
      const state = updater.isIdle() ? 'restarting' : 'waiting';
      const version = updateFacts(paths).pendingUpdate?.version;
      later(() => updater.request());
      return { state, ...(version && { version }) };
    },
  };
}
