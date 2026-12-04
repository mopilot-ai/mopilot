// The Host's handler for `host.auditRead` (feature `audit`): the lines after a sequence number, for the app's own "Activity on this machine" view. A phone cannot read it: the record names every device and what each did. A Mac paired by code reads only the lines it did itself.
import { HostRefusal } from '../hostFs.mjs';
import { UnsupportedError } from '../errors.mjs';

/** A line as the Mac that did it is told it: what happened and when, never the chain around it (another client's line) nor a `what` that names another client. @param {any} line */
const asOwn = ({ seq, at, kind, chat, turn, harness, by, what }) => {
  const { addedBy: _added, succeeds: _before, ...rest } = { ...what };
  return { seq, at, kind, chat, turn, harness, by, what: rest };
};

/** @param {{ audit?: ReturnType<typeof import('../audit.mjs').createAudit> }} deps */
export default ({ audit }) => ({
  handlers: {
    'host.auditRead': (
      /** @type {{ after: number, limit: number }} */ p,
      /** @type {string} */ kind,
      /** @type {{ principal?: () => { fingerprint?: string } | null | undefined } | undefined} */ who,
    ) => {
      if (!audit) throw new UnsupportedError('This host keeps no audit record.');
      if (kind === 'desktop' || kind === 'cli') return audit.read(p);
      // a controller sees what it did here, never the other devices or what they did (#5743)
      const own = kind === 'controller' ? who?.principal?.()?.fingerprint : undefined;
      if (!own) throw new HostRefusal('forbidden', 'This client may not read the record.');
      const page = audit.read({ ...p, by: own });
      return { ...page, lines: page.lines.map(asOwn) };
    },
  },
});
