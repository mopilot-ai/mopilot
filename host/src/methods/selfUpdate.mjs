// The Host's handlers for `host.update*` (../sessionUpdate.mjs): taking an update over a paired session.
import { UnsupportedError } from '../errors.mjs';

/** @param {{ selfUpdate?: ReturnType<typeof import('../sessionUpdate.mjs').createSessionUpdate> }} deps */
export default ({ selfUpdate }) => {
  const taking = () => {
    if (!selfUpdate) throw new UnsupportedError('This host cannot be updated this way.');
    return selfUpdate;
  };
  return {
    handlers: {
      'host.updateInfo': () => taking().info(),
      'host.updateBegin': (/** @type {any} */ p) => taking().begin(p),
      'host.updateChunk': (/** @type {any} */ p) => taking().chunk(p),
      'host.updateCommit': (/** @type {any} */ p) => taking().commit(p),
    },
  };
};
