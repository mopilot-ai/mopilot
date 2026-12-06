// opencode over ACP: `opencode acp`. Its modes are its primary agents, sent as the values of its `mode` config option
// (no modes list): build (its own permission settings) and plan (no edits), plus the two MoPilot adds through
// OPENCODE_CONFIG_CONTENT so the composer can choose how much it may do: mopilot-ask (asks before edits, commands and
// web fetches) and mopilot-full (runs them without asking). The config is only this process's, merged over the user's
// own and never written to it. /init, /review, /compact come through its command list. Sessions load, resume and
// fork. Sharing a session (a public link on opncd.ai) is turned off the same way. Provider logins happen in its own
// terminal UI (`opencode auth login`). A failing provider (a rate limit, a header timeout) is retried in silence, with
// no update and no prompt result, so opencode prints its errors to stderr (--print-logs at ERROR) and providerError
// reads its stream errors from there for the running prompt (acp/providerErrors.cjs, #1534). The level's spelling
// depends on the version: 1.x takes only ERROR and 2.x only error, and either quits at once on the other.
const { toolVersion } = require('../../platform/toolVersion.cjs');
const { opencodeStreamError } = require('../acp/providerErrors.cjs');
const { opencodeServers, opencodeLayer } = require('./opencodeMcp.cjs');
const { opencodeIsolation } = require('./opencodeIsolation.cjs');
const { opencodeNative } = require('../opencode/native/index.cjs');

// opencode (1.19.6) decodes a percent escape in its folder's path (`%2f` as `/`), so it looks in a folder that isn't
// there: its session opens, but it starts no MCP server and runs no prompt
const ESCAPE = /%[0-9a-f]{2}/i;
const folderProblem = (cwd) => {
  const escape = ESCAPE.exec(cwd)?.[0];
  return escape
    ? `opencode can't work in ${cwd}: it reads "${escape}" in a folder's path as an escaped character. Rename the folder, or continue this chat on another harness.`
    : null;
};
const ASK = { edit: 'ask', bash: 'ask', webfetch: 'ask' };
const FULL = { edit: 'allow', bash: 'allow', webfetch: 'allow', external_directory: 'allow' };
const CONFIG = {
  share: 'disabled',
  // a new chat opens on Ask, the row its composer shows selected, not on build's own settings (#5937)
  default_agent: 'mopilot-ask',
  agent: {
    'mopilot-ask': { mode: 'primary', description: 'Asks before edits, commands and web fetches', permission: ASK },
    'mopilot-full': { mode: 'primary', description: 'Edits, runs commands and fetches without asking', permission: FULL },
  },
};

/**
 * `opencode acp` with its errors on stderr, at the level spelled as this binary takes it; a version it doesn't tell
 * gets opencode's default level, which both spellings' versions start with (stderr is kept as a bounded tail).
 * @param {{ bin: string, env: Record<string, string | undefined> }} ctx
 */
async function launch({ bin, env }, version = toolVersion) {
  const major = Number(/^(\d+)\./.exec((await version(bin, { env })) ?? '')?.[1] ?? NaN);
  const level = Number.isNaN(major) ? [] : ['--log-level', major >= 2 ? 'error' : 'ERROR'];
  return { args: ['acp', '--print-logs', ...level], env: {} };
}

module.exports = {
  label: 'opencode',
  bins: ['opencode'],
  launch,
  providerError: opencodeStreamError,
  env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(CONFIG) },
  privacyDefaults: ['session sharing (share: disabled)'],
  admission: { handshakeTimeoutMs: 10_000 },
  folderProblem,
  anchors: { plan: 'readOnly', build: 'ask', 'mopilot-ask': 'ask', 'mopilot-full': 'full' },
  // build follows the user's own opencode permissions: it is opencode's own agent, in the mode menu (#1875)
  permissionModes: { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' },
  agentModes: ['build'],
  plan: { configOption: 'mode', value: 'plan' },
  // opencode tells the model a plan turn is over only when its own build agent follows; MoPilot's agents get it from here
  afterPlan:
    '<system-reminder>Your operational mode has changed from plan to build. You are no longer in read-only mode. You are permitted to make file changes, run shell commands, and utilize your arsenal of tools as needed.</system-reminder>',
  // 2.x keeps a turn's background children and shells going after the prompt has answered, and a finished shell wakes
  // the session with no prompt: that work is a turn of its own (acp/lateWork.cjs), not an unattended harness
  lateWork: true,
  loginCommand: ['opencode', 'auth', 'login'],
  // its free models run with no login: `auth login` only connects the user's own providers
  signInOptional: true,
  // its own server lists providers and connects one by a key or a browser sign-in: no terminal (electron/harness/opencode)
  providerConnect: true,
  // the providers Add provider lists first, in this order (the rest follow alphabetically; one not in its catalog, or connected, is skipped)
  popularProviders: ['openai', 'anthropic', 'google', 'openrouter', 'github-copilot', 'deepseek', 'xai', 'mistral', 'groq'],
  // `opencode --session <id>` continues a session (checked against `opencode --help`, 1.18.35)
  resumeCommand: (id) => `opencode --session ${id}`,
  // 2.4+ takes a message into the prompt that is running through its own `_session/steering` ACP extension; an older
  // one answers method-not-found, and the message is kept in the chat's queue as before
  steering: true,
  // AGENTS.md, with CLAUDE.md as the project fallback; the user-level file is ~/.config/opencode/AGENTS.md
  instructionsFiles: ['AGENTS.md', '~/.config/opencode/AGENTS.md'],
  // the MCP servers in the user's own opencode settings, and the layer over them that turns some off for MoPilot's process only (#1575; electron/harness/acp/ownMcp.cjs)
  mcp: { servers: (env, cwd) => opencodeServers(env, undefined, cwd), off: (names) => opencodeLayer(CONFIG, names) },
  // 2.x sends a background sub-agent's child session as `opencode/session/child_update` ext notifications only when
  // initialize's clientCapabilities asks (its service reads the meta there); each names the child and carries its
  // status or the child's own update (electron/harness/acp.cjs, core/crates/translate/src/agents.rs)
  clientMeta: { 'opencode/child-session-updates': true },
  // 2.x reports its compaction as `compaction_update` (running, then done with its summary) when the client names `compaction`;
  // without it, a marker in session_info_update meta that nothing here reads (core/crates/translate/src/translator.rs)
  clientSession: { compaction: {} },
  extensions: {
    'opencode/session/child_update': (/** @type {any} */ params) => {
      const child = {
        id: params.childSessionId,
        parentID: params.parentSessionId,
        depth: params.depth,
        ...(params.title ? { title: params.title } : {}),
      };
      // the child's own update already names it; a status is the only signal that says the child is done
      if (params?.type === 'update' && params.update) return { update: params.update };
      return {
        update: {
          sessionUpdate: 'opencode/child_status',
          status: params?.status,
          _meta: { 'opencode/child-session': { ...child, status: params?.status } },
        },
      };
    },
  },
  // 2.x on MoPilot's own server instead of `opencode acp`, behind its flag (harness/opencode/native)
  native: opencodeNative,
  // MoMo's chats: a process of their own with opencode's own tools, instructions and settings off (#2278)
  isolation: opencodeIsolation,
};
