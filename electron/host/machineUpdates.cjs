// What the machines service needs to bring a machine's Host up to date: the rows' update states, the updater (joined to MoPilot's published release for a machine with no ssh) and the automatic updates.
const path = require('node:path');
const { appHostBuild, appHostVersion } = require('./bundle.cjs');
const { createHostUpdater } = require('./hostUpdate.cjs');
const { createUpdateStates } = require('./updateStates.cjs');
const { createAutoUpdate, triesFile } = require('./autoUpdate.cjs');
const { createReleaseSource, relayUpdateOn } = require('./releaseSource.cjs');
const { inPackagedApp } = require('../platform/core.cjs');

/**
 * @param {Pick<Parameters<typeof createHostUpdater>[0], 'channel' | 'registry' | 'bundle' | 'identity' | 'status' | 'session' | 'allowed'> & { root: string, dir: string }} o `root`: the app's own folder; `dir`: the user data dir
 */
function createMachineUpdates({ root, dir, ...options }) {
  const production = inPackagedApp(root);
  const releases = createReleaseSource({ dir: path.join(dir, 'host-release'), version: () => appHostVersion(root), production });
  const updates = createUpdateStates({
    appBuild: () => appHostBuild(root),
    appVersion: () => appHostVersion(root),
    releaseBuild: () => releases.buildId(),
  });
  const updater = createHostUpdater({
    ...options,
    ...updates.forUpdater,
    overRelay: () => relayUpdateOn({ production }),
    release: releases.get,
  });
  let build = '';
  /** The Host build this app carries, read once. */
  const appBuild = () => (build ||= appHostBuild(root));
  /**
   * An older Host reached over ssh is brought up to this app's build by itself (autoUpdate.cjs).
   * @typedef {Parameters<typeof createAutoUpdate>[0]} Auto
   * @param {Auto['allowed']} allowed @param {Auto['on']} on @param {Auto['rows']} rows @param {Auto['update']} update
   */
  const automatically = (allowed, on, rows, update) => {
    const registry = /** @type {Auto['registry']} */ (/** @type {unknown} */ (options.registry));
    return createAutoUpdate({ registry, allowed, on, rows, update, appBuild, store: triesFile(path.join(dir, 'host-auto-update.json')) });
  };
  /**
   * The row's Update: refused for a newer Host, its state and progress kept for the row.
   * @param {string} id @param {(() => boolean) | undefined} automaticEnabled the live preference, for an automatic one @param {() => void} changed
   */
  const runUpdate = (id, automaticEnabled, changed) => {
    updates.refuseNewer(/** @type {any} */ (options.registry.list().find((r) => r.id === id)));
    return updates.run(id, (ownsUpdate, progress) => updater.update(id, undefined, { ownsUpdate, progress, automaticEnabled }), changed);
  };
  return { updates, updater, runUpdate, appBuild, automatically };
}

module.exports = { createMachineUpdates };
