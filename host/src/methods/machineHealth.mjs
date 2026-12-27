// The Host's handler for `host.health` (feature `machineHealth`): free disk where this user's work is, and whether memory is critically low.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { MACHINE_HEALTH_METHOD } from '../../../shared/host/methods/machineHealth.mjs';

const require = createRequire(import.meta.url);
const { readDarwin, levelOfFree } = require('../../../electron/platform/memoryPressure.cjs');
const { noteIgnored } = require('../../../electron/ignored.cjs');

/** @param {{ platform?: string, statfs?: (p: string) => Promise<any>, darwin?: () => Promise<string | null>, home?: string }} [o] */
export async function readHealth({
  platform = process.platform,
  statfs = (p) => fs.promises.statfs(p),
  darwin = readDarwin,
  home = os.homedir(),
} = {}) {
  /** @type {number | null} */
  let freeDisk = null;
  try {
    const s = await statfs(home);
    freeDisk = s.bavail * s.bsize;
  } catch (error) {
    noteIgnored('read the free disk space', error);
  }
  const level = platform === 'darwin' ? await darwin() : levelOfFree(os.freemem() / os.totalmem());
  return { freeDisk, memoryCritical: level === 'critical' };
}

export default () => ({ handlers: { [MACHINE_HEALTH_METHOD]: () => readHealth() } });
