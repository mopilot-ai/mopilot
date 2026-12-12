// The release of the app that built this Host's archive, as the archive recorded it (`APP_VERSION` beside the bundle): read once; '' for a Host that was not unpacked from one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** One file the archive recorded beside the bundle ('' when there is none). @param {string} file */
export const recorded = (file) => {
  try {
    return fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', file), 'utf8').trim();
  } catch {
    return '';
  }
};

/** The version of the app that built this Host's archive ('' for one that was not unpacked from one, or from before archives recorded it): a build id has no order, a version does. */
export const hostAppVersion = recorded('APP_VERSION');

/** The build id this Host's archive recorded ('' for one that was not unpacked from one): what `status.build` reports and the app compares. */
export const hostBuildId = recorded('BUILD_ID');

/** Whether this Host was unpacked from a build (every archive records its build id): such a Host trusts only the release keys baked into it. */
export const hostPackaged = hostBuildId !== '';

/** The sequence number of the release this Host's archive belongs to, 0 for one that records none. */
export const hostReleaseSeq = Number(recorded('RELEASE_SEQ')) || 0;
