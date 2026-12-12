// The Host's handler for `host.usage` (feature `planUsage`): this machine's plan usage per login, for the user's own computer; a phone reads it through that computer.
import { HostRefusal } from '../hostFs.mjs';
import { UnsupportedError } from '../errors.mjs';
import { PLAN_USAGE_METHOD } from '../../../shared/host/methods/planUsage.mjs';

/** @param {{ planUsage?: (p: { refresh: boolean }) => Promise<object> }} deps */
export default ({ planUsage }) => ({
  handlers: {
    [PLAN_USAGE_METHOD]: (/** @type {{ refresh: boolean }} */ p, /** @type {string} */ kind) => {
      if (!planUsage) throw new UnsupportedError('This host reads no plan usage.');
      if (kind !== 'desktop' && kind !== 'cli') throw new HostRefusal('forbidden', 'This client may not read plan usage.');
      return planUsage(p);
    },
  },
});
