// Command line flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['cli'];

export const DEFS = [
  {
    key: 'cli.enabled',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'The `mopilot` command line (docs/command-line.md): main listens on a private socket (a named pipe on Windows) for the commands electron/cli/policy.cjs exposes, and Settings → General offers Install command line tool; off, nothing listens and the row is hidden',
  },
];
