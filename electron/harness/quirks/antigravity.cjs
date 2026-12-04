// Launch Antigravity over ACP: Google's agy CLI (its `acp` command), or the standalone server (localharness_external beside it).
const { compareVersions } = require('../../../shared/semver.mjs');
const { toolVersion } = require('../../platform/toolVersion.cjs');
const dialect = require('./antigravityDialect.cjs');
const { readEmail } = require('./antigravityAccount.cjs');
const { antigravityServers } = require('./antigravityMcp.cjs');
/** Whether `bin` is the `agy` CLI, which serves ACP as its `acp` subcommand and takes none of the server's flags. */
const isCli = (/** @type {string | undefined} */ bin) => /(^|[\\/])agy(\.exe|\.cmd)?$/i.test(bin ?? '');
/** The first agy that has `acp` (an older CLI, 1.4.7, refuses it at admission). */
const MIN_CLI = '1.5.18';
/** The first agy verified to take `acp --disable-telemetry`; an older or unreadable one is launched without it. */
const TELEMETRY_CLI = '1.5.20';
const semver = (/** @type {string | null | undefined} */ s) => /\d+\.\d+\.\d+/.exec(s ?? '')?.[0];

module.exports = {
  label: 'Antigravity',
  // the agy CLI first (Google's official, self-updating install); a CLI from before `agy acp` existed is found too, and
  // its admission refuses it, unless the standalone server is installed (`usable` below)
  bins: ['agy', 'agy.exe', 'agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe'],
  // two programs whose version numbers don't compare: the newest agy, else the newest server, never ranked together
  binGroups: [
    ['agy', 'agy.exe'],
    ['agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe'],
  ],
  // an agy older than `acp` doesn't hide a working standalone server: the next group is taken instead. An unreadable
  // version is given the benefit of the doubt, and admission has the last word.
  usable: ({ bin, version }) => {
    if (!isCli(bin)) return true;
    const v = semver(version);
    return !v || compareVersions(v, MIN_CLI) >= 0;
  },
  // `agy acp --login` signs in for ACP use (agy's own sign-in, in a terminal: it prints a URL and waits for a pasted
  // code); the standalone server has no such command
  loginFor: (bin) => (isCli(bin) ? ['agy', 'acp', '--login'] : null),
  // agy signs in itself over ACP authenticate (`oauth-personal` opens the browser and returns by a loopback redirect, no
  // code to paste), so that is the primary button and the terminal login only a fallback; the other methods stay behind
  // "Other ways to sign in"
  signIn: { primary: 'oauth-personal' },
  // Linux's empty uid is part of Google's ACP Registry launch command for the server. No client identity is
  // impersonated. `agy acp` quits on --nosyslog_on_start; its own switch is --disable-telemetry.
  // The telemetry flag is spelled from the binary's own version: an agy that doesn't take it would quit on it. --process-per-session
  // (agy's docs: required for the HTTP MCP servers a client configures, which plugins' are) serves the one session from its own worker
  // process; MoPilot still runs one agy per chat (checked on 1.5.20: one worker, the session's prompt and instructions work).
  launch: async (
    /** @type {{ bin?: string, env?: Record<string, string | undefined>, platform?: string }} */ { bin, env, platform = process.platform },
    version = toolVersion,
  ) => {
    if (!bin || !isCli(bin)) return { args: [...(platform === 'linux' ? ['--uid='] : []), '--nosyslog_on_start'] };
    const v = semver(await version(bin, { env }));
    return { args: v && compareVersions(v, TELEMETRY_CLI) >= 0 ? ['acp', '--disable-telemetry', '--process-per-session'] : ['acp'] };
  },
  // The CLI's telemetry and the server's absl startup syslog event are disabled; this does not change the account's
  // data-sharing settings.
  privacyDefaults: ['--disable-telemetry (the agy CLI, 1.5.20 or newer)', 'syslog_on_start=false (the standalone ACP server)'],
  // agy's ACP gives no email; its own server log names the signed-in account (best effort)
  accountEmail: readEmail,
  // the MCP servers in agy's own settings: listed only, MoPilot can't turn one off for its process (acp/ownMcp.cjs)
  mcp: { servers: (/** @type {any} */ env) => antigravityServers(env) },
  admission: { handshakeTimeoutMs: 10_000 },
  // agy's dialect (antigravityDialect.cjs): the generic adapter calls these where a harness differs
  // only the commands its ACP server handles are offered (the rest of the terminal's reach the model as text)
  normalizeUpdate: dialect.normalizeUpdate,
  // a question agy asks as a permission (interaction_*) is never answered for the user, in Full access too
  isQuestion: dialect.isQuestion,
  refuseText: dialect.refusedCommand,
  // a quota notice or Google's quota error, as the turn's usage limit with its reset; Google's other errors in its words
  limitOf: dialect.quotaOf,
  failureWords: dialect.failureWords,
  // a session agy no longer has (it restarted, or couldn't rebuild its agent) is reopened once, with one notice
  sessionLost: dialect.sessionLost,
  // the plan (and its upgrade page) the session reports, the warning on a risky "always allow", the chat's instructions
  tierOf: dialect.tierOf,
  securityWarning: dialect.securityWarning,
  newSessionMeta: dialect.newSessionMeta,
  // replies and thoughts that arrive after end_turn (a schedule, a subagent) join the turn they belong to
  lateReplies: true,
  // reopened with session/resume where it offers load too: agy 1.5.20 keeps the context and replays nothing (about 1.3 s)
  preferResume: true,
  // the usage_update of a compaction carries the total from before it
  staleUsageAfterCompact: true,
  // Native modes, instruction discovery, isolation and session-scoped MCP are negotiated or left unclaimed.
};
