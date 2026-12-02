// A chat's own earlier MoPilot tool servers: a model that replays its history reaches for a tool under a name the new session no longer has.
const { sageServersCalled } = require('./clientMethods.cjs');

/** What a call to another chat's server is shown with (and what a stale own-server call never is: that one is not learned from). */
const FOREIGN_REFUSAL = "Refused: this tool belongs to another chat's MoPilot session.";
const STALE_REFUSAL = 'This tool name is from an earlier session of this chat and no longer exists; use the tools listed in this session.';

/**
 * The tool servers this chat's own transcript shows it calling (a refused foreign call, recorded as one, is not the chat's own).
 * @param {{ readKindsAsync?: Function, readAsync: Function }} items @param {string} key
 * @returns {Promise<Set<string>>}
 */
async function ownPastServers(items, key) {
  const recs = typeof items.readKindsAsync === 'function' ? await items.readKindsAsync(key, ['update']) : await items.readAsync(key);
  const found = new Set();
  for (const r of recs) {
    const u = r?.update;
    if (r?.t !== 'update' || u?.sessionUpdate !== 'tool_call' || u.rawOutput === FOREIGN_REFUSAL) continue;
    for (const n of sageServersCalled(u)) found.add(n);
  }
  return found;
}

/** Whether every MoPilot server a tool call names is one this chat held in an earlier session (and not now). */
function isStaleOwnCall(toolCall, chat) {
  const called = sageServersCalled(toolCall);
  if (!called.size || !chat.pastServers) return false;
  for (const n of called) if (n === chat.serverName || !chat.pastServers.has(n)) return false;
  return true;
}

module.exports = { FOREIGN_REFUSAL, STALE_REFUSAL, ownPastServers, isStaleOwnCall };
