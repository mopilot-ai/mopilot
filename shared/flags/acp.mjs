// ACP harness runtime flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['acp'];

export const DEFS = [
  {
    key: 'acp.proxy',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'ACP harness processes start with loopback kept off any proxy and, on macOS with no proxy variable set, the system HTTP and HTTPS proxy and its bypass list (electron/harness/acp/network.cjs)',
  },
  {
    key: 'acp.signInMethods',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'ACP sign-in methods: agents are told this client runs terminal sign-ins, and an `env_var` method asks for its values in MoPilot, kept encrypted and set at every start (electron/harness/acp/envAuth.cjs)',
  },
];
