// The Host's update commands run from a terminal (`update`, `relay-update`, `use-installed`) and the serving Host's way of taking an update over a paired session (sessionUpdate.mjs).
import { createPairing } from './pairing.mjs';
import { hostAppVersion } from './hostRelease.mjs';
import { callHost } from './server.mjs';
import { createSessionUpdate, runUpdateCli, setSessionUpdate } from './sessionUpdate.mjs';
import { stageUpdate, updateKeysOf, dropStagedVersions, newerStagedVersion, floorStill, UPDATE_DEFERRED_EXIT } from './update.mjs';

/**
 * `update --manifest <https url or file>`: stages the version, then asks a serving Host to restart into it.
 * With `--expect-floor <seq>` it takes the version only if this Host still has that update floor and nothing staged, checked again under the trust lock where it is accepted; otherwise it takes nothing and exits with `UPDATE_DEFERRED_EXIT`.
 * @param {{ paths: { dataDir: string, configDir: string, socketPath: string }, manifest: string | undefined, expectFloor?: number, noRestart?: boolean, fetchFn: typeof fetch, coreLoads?: (addon: string) => string, out: (line: string) => void, err: (line: string) => void }} o `noRestart`: the serving Host that runs this for an app asks for its own restart, once it has answered
 * @returns {Promise<number>} the exit code
 */
export async function updateCommand({ paths, manifest, expectFloor, noRestart, fetchFn, coreLoads, out, err }) {
  if (!manifest) {
    err('Usage: mopilot-host update --manifest <https url or file> [--expect-floor <seq>] [--data-dir <dir>]');
    return 1;
  }
  const expecting = expectFloor !== undefined;
  const changed = () => expecting && !floorStill(paths.dataDir, expectFloor);
  const deferred = () => Object.assign(new Error('This Host took another update first; nothing was taken.'), { code: 'update_deferred' });
  let accepting = false;
  try {
    if (changed()) throw deferred();
    const trusted = updateKeysOf(paths.configDir);
    /** @type {typeof trusted} */
    const keyStore = !expecting
      ? trusted
      : {
          ...trusted,
          withCurrentTrust: (signed, context, accept) =>
            trusted.withCurrentTrust(signed, context, () => {
              if (changed()) throw deferred();
              accepting = true;
              return accept();
            }),
        };
    const staged = await stageUpdate({
      source: manifest,
      dataDir: paths.dataDir,
      fetchFn,
      keys: keyStore.entries(),
      keyStore,
      hostId: createPairing({ configDir: paths.configDir }).hostId(),
      coreLoads,
    });
    out(staged.staged ? `Staged version ${staged.version}.` : `Version ${staged.version} was already here.`);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    const code = /** @type {any} */ (e)?.code;
    // a floor that moved can make the manifest's own check refuse before the lock is reached; a trust write under way is over soon
    return code === 'update_deferred' || (expecting && code === 'trust_busy') || (!accepting && changed()) ? UPDATE_DEFERRED_EXIT : 1;
  }
  if (noRestart) return 0;
  const asked = await callHost(paths.socketPath, 'update');
  if (!asked) out('No Host is running; the new version starts with the next `serve`.');
  else if (asked.result?.state === 'restarting') out('The Host is idle and restarts now.');
  else out('The Host restarts into it as soon as it is idle.');
  return 0;
}

/**
 * `relay-update <on|off>`: whether a paired computer may update this Host over the relay.
 * @param {{ configDir: string, to: string | undefined, out: (line: string) => void, err: (line: string) => void }} o
 * @returns {number} the exit code
 */
export function relayUpdateCommand({ configDir, to, out, err }) {
  if (to !== 'on' && to !== 'off') {
    err('Usage: mopilot-host relay-update <on|off> [--data-dir <dir>]');
    return 1;
  }
  setSessionUpdate(configDir, to === 'on');
  out(to === 'on' ? 'A paired computer may now update this Host over the relay.' : 'Updating over the relay is off.');
  return 0;
}

/** `use-installed`: a version an update staged gives way to the Host just installed (install.sh), unless it is newer than that one. @param {{ dataDir: string, out: (line: string) => void, err: (line: string) => void, installed?: string }} o `installed`: this executable's own version @returns {number} the exit code */
export function keepInstalledCommand({ dataDir, out, err, installed = hostAppVersion }) {
  const newer = newerStagedVersion(dataDir, installed);
  if (newer) {
    err(
      `MoPilot: this Host already updated to ${newer}, which is newer than the ${installed || 'unknown version'} just installed. Install that version or a later one.`,
    );
    return 1;
  }
  dropStagedVersions(dataDir);
  out('The installed version of the Host runs from its next start.');
  return 0;
}

/**
 * The serving Host's session updates, committing through its own `update` command in a child.
 * @param {Omit<Parameters<typeof createSessionUpdate>[0], 'commit'> & { paths: { dataDir: string, configDir: string }, env: NodeJS.ProcessEnv, spawnFn: typeof import('node:child_process').spawn }} o
 */
export const servingSessionUpdate = ({ env, spawnFn, ...options }) =>
  createSessionUpdate({
    ...options,
    commit: (manifest, expectFloor) => runUpdateCli({ dataDir: options.paths.dataDir, manifest, expectFloor, env, spawnFn }),
  });
