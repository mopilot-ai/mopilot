// A Claude Code session kept apart from the coding side (MoMo's chat, #2139): no CLAUDE.md (the user-level
// ~/.claude/CLAUDE.md included), no auto memory, and default deny for tools (#2305): none of Claude Code's own tools, no MCP
// server but MoPilot's own (whose tools the registry's chat scope already keeps to MoMo's), no claude.ai connectors
// and no skills, and a call to any other tool refused in every permission mode. Still applied (degraded, #2139): the
// user's hooks and output style (settingSources is kept, so logins and permissions keep working).

/**
 * The CLI's own switches: no memory files, no auto memory, and none of the account's claude.ai connectors (Gmail, Drive…),
 * which would send data outside MoMo's sources and trust rules.
 */
const ISOLATED_ENV = Object.freeze({
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
});

/**
 * Turn a session's options into an isolated session's, in place. Tools are an allowlist, never a list of what to take
 * away: the CLI gets an empty built-in tool set (`--tools ""`: no Bash, Read, Agent, Workflow, Monitor, WebFetch, WebSearch,
 * Cron… nor any tool a later CLI adds), loads only the MCP servers in `mcpServers` (`--strict-mcp-config`: MoPilot's
 * own, added after this; not the user's, a project's or a plugin's) and no claude.ai connectors, and lists no skills (the
 * prompt's skill listing; with no Skill tool none could run). A permission mode's auto-allowed built-ins go too: only
 * MoPilot's read-only tools are added to that list afterwards (injectSdkMcpServers).
 * @param {{ env?: Record<string, string | undefined>, settings?: any, tools?: unknown, strictMcpConfig?: boolean,
 *   skills?: unknown, allowedTools?: string[] }} options the SDK query options
 */
function isolateOptions(options) {
  options.env = { ...options.env, ...ISOLATED_ENV };
  options.settings = { ...(options.settings ?? {}), autoMemoryEnabled: false };
  options.tools = [];
  options.strictMcpConfig = true;
  options.skills = [];
  if (Array.isArray(options.allowedTools)) options.allowedTools = [];
}

/**
 * A task that MoMo's home on another of the user's machines started on this one (host/src/homeGate.mjs, #5474 F4): its CLI
 * reads none of this machine's own settings (`settingSources: []`: no allow rules, hooks or plugins from the user's, a
 * project's or the folder's settings; the organization's managed settings still apply, as the CLI always loads them),
 * loads only the MCP servers MoPilot gives it (`--strict-mcp-config`) and none of the account's claude.ai connectors. Its
 * own tools stay (sessionTools.cjs gives it none of MoPilot's tools or plugins): the task is real work, held to "Ask for approval"
 * or read-only by the home gate.
 * @param {{ env?: Record<string, string | undefined>, settingSources?: string[], strictMcpConfig?: boolean }} options the SDK
 *   query options, changed in place
 */
function withoutMachineRules(options) {
  options.settingSources = [];
  options.strictMcpConfig = true;
  options.env = { ...options.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
}

const DENIED = 'This chat can use only the tools MoPilot gave it.';
/** canUseTool's answer, in an isolated session, for a tool that isn't one of MoPilot's own it was given. */
const ISOLATED_DENIAL = Object.freeze({ behavior: /** @type {const} */ ('deny'), message: DENIED });
/** The same refusal from a PreToolUse hook, which the CLI runs in every permission mode (canUseTool isn't asked under Full access). */
const HOOK_DENIAL = Object.freeze({
  hookSpecificOutput: Object.freeze({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: DENIED }),
});

/**
 * Default deny for an isolated session's tool calls, past what `--tools ""` and `--strict-mcp-config` already keep out (a
 * tool an older or newer CLI still offers): a PreToolUse hook refuses any tool `given` doesn't name, in every permission
 * mode, and the permission check refuses it without a card; a given tool goes on to the session's own check.
 * @param {{ canUseTool?: (toolName: string, input: any, o: any) => any, hooks?: Record<string, any[]> }} options the SDK
 *   query options, changed in place
 * @param {(toolName: string) => boolean} given
 */
function confineTools(options, given) {
  const ask = options.canUseTool;
  options.canUseTool = (toolName, input, o) => (given(toolName) && ask ? ask(toolName, input, o) : Promise.resolve({ ...ISOLATED_DENIAL }));
  const gate = async (/** @type {{ tool_name?: unknown }} */ input) =>
    typeof input?.tool_name === 'string' && given(input.tool_name) ? {} : HOOK_DENIAL;
  const hooks = options.hooks ?? {};
  options.hooks = { ...hooks, PreToolUse: [{ hooks: [gate] }, ...(hooks.PreToolUse ?? [])] };
}

/**
 * The adapter's setters for chats kept apart, on its `state`: `setIsolated` (MoMo's chats), `alsoIsolate` (one more kind of
 * chat held the same way, a bot's request chat), `setApart` (state.cjs `apart`) and `setKeptName` (state.cjs `keptName`).
 * @param {{ isolated?: ((chatId: string) => boolean) | null, apart?: ((chatId: string) => boolean) | null,
 *   keptName?: ((chatId: string) => string | null) | null,
 *   ownAttachment?: ((chatId: string, ids: string[], file: string) => Promise<boolean>) | null }} state
 */
function apartSetters(state) {
  /** @type {((chatId: string) => boolean) | null} */
  let first = null;
  /** @type {((chatId: string) => boolean)[]} */
  const more = [];
  const apply = () => {
    state.isolated = (chatId) => first?.(chatId) === true || more.some((rule) => rule(chatId) === true);
  };
  return {
    setIsolated(/** @type {(chatId: string) => boolean} */ rule) {
      first = rule;
      apply();
      return rule;
    },
    alsoIsolate(/** @type {(chatId: string) => boolean} */ rule) {
      more.push(rule);
      apply();
      return rule;
    },
    setOwnAttachment: (/** @type {(chatId: string, ids: string[], file: string) => Promise<boolean>} */ rule) =>
      (state.ownAttachment = rule),
    setApart: (/** @type {(chatId: string) => boolean} */ rule) => (state.apart = rule),
    setKeptName: (/** @type {(chatId: string) => string | null} */ rule) => (state.keptName = rule),
  };
}

module.exports = { apartSetters, isolateOptions, confineTools, withoutMachineRules, ISOLATED_ENV, ISOLATED_DENIAL, HOOK_DENIAL };
