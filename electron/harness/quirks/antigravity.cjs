// Launch Antigravity over ACP: Google's standalone server (localharness_external beside it), or the `agy` CLI's `acp`.
/** Whether `bin` is the `agy` CLI, which serves ACP as its `acp` subcommand and takes none of the server's flags. */
const isCli = (/** @type {string | undefined} */ bin) => /(^|[\\/])agy(\.exe|\.cmd)?$/i.test(bin ?? '');

module.exports = {
  label: 'Antigravity',
  // the server first; a CLI from before `agy acp` existed (1.4.7) is found too, and its admission refuses it
  bins: ['agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe', 'agy', 'agy.exe'],
  // two programs whose version numbers don't compare: the newest server, else the newest agy, never ranked together
  binGroups: [
    ['agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe'],
    ['agy', 'agy.exe'],
  ],
  // Linux's empty uid is part of Google's ACP Registry launch command for the server. No client identity is
  // impersonated. `agy acp` (1.5.18) quits on --nosyslog_on_start and has no startup syslog flag of its own.
  launch: ({ bin, platform = process.platform }) =>
    isCli(bin) ? { args: ['acp'] } : { args: [...(platform === 'linux' ? ['--uid='] : []), '--nosyslog_on_start'] },
  // The server's absl startup syslog flag is disabled; this does not change the account's data-sharing settings.
  privacyDefaults: ['syslog_on_start=false (the standalone ACP server)'],
  admission: { handshakeTimeoutMs: 10_000 },
  // Native modes, instruction discovery, isolation and session-scoped MCP are negotiated or left unclaimed.
};
