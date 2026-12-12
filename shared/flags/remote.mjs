// Mobile Remote flags: append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['remote'];

export const DEFS = [
  {
    key: 'remote.folderPicker',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      "A paired phone may browse folders under this Mac's home folder and start a chat in one (folders.list; never a hidden folder or the Library); off, the phone picks a saved project",
  },
  kill(
    'remote.enabled',
    'Mobile Remote (electron/remote): a kill switch only; it exists for every signed-in account while it is on (electron/remote/phoneAccess.cjs)',
  ),
];
