// The Host's handler for `host.gitHistory` (feature `gitHistory`): the commits and branches of a chat's folder and one commit's or comparison's patch, read as its other git reads are (../hostRead.mjs). Without a folder service the Host cannot serve it.
import { UnsupportedError } from '../errors.mjs';
import { createHostRead } from '../hostRead.mjs';

/** @param {{ hostFs?: Parameters<typeof createHostRead>[0]['hostFs'] }} deps */
export default ({ hostFs }) => {
  const read = hostFs ? createHostRead({ hostFs }) : null;
  return {
    handlers: {
      'host.gitHistory': (/** @type {any} */ p) => {
        if (!read) throw new UnsupportedError('This host cannot read a folder’s history.');
        return read.history(p);
      },
    },
  };
};
