// A request chat (a bot answering someone outside, role 'ask') is held to an allowlist, never a list of what to take away: of the app's registered tools it sees and calls only ASK_TOOLS, and its harness session is kept apart (no built-in tools, none of the user's MCP servers or plugins). A harness that can't be kept apart that way answers no request.
const { botRoleOf } = require('../../shared/molly/chat.mjs');
const { familyOf } = require('../session/contract/route.cjs');

/** Everything a request chat may use: reading the bot's items and the other bots, a comment on an item, and its reply. A tool added later is closed to it until it is named here. */
const ASK_TOOLS = Object.freeze(['bot_item_list', 'bot_item_show', 'bot_list', 'bot_item_comment', 'bot_reply']);
const allowed = new Set(ASK_TOOLS);

/**
 * Closes every other registered tool (the app's, a gateway's MCP server's, the browser's, computer use) to the chats `outside` names.
 * @returns {(() => void)[]} the removers (none for a stand-in registry that closes nothing)
 */
const closeAllButAsk = (registry, outside) =>
  typeof registry.closeTo === 'function' ? [registry.closeTo((name, chatId) => !allowed.has(name) && outside(chatId))] : [];

/**
 * Has the Claude Code adapter keep request chats apart, as it does MoMo's.
 * @param {{ alsoIsolate?: (rule: (chatId: string) => boolean) => void } | null | undefined} claude
 * @param {() => { records?: Map<string, { meta?: unknown }> } | null | undefined} chats
 * @returns {(kind: string) => boolean} whether a request chat on harness `kind` is kept apart; false for all when nothing took the rule
 */
function confineRequestChats(claude, chats) {
  let able = false;
  if (typeof claude?.alsoIsolate === 'function') {
    claude.alsoIsolate((chatId) => botRoleOf(chats()?.records?.get(chatId)?.meta) === 'ask');
    able = true;
  }
  return (kind) => able && familyOf(kind) === 'claude';
}

module.exports = { ASK_TOOLS, closeAllButAsk, confineRequestChats };
