// Whose work an ACP session update is: the chat's own agent, or a sub-agent it launched, whose updates come in the same session.
'use strict';

/**
 * The sub-agent an update is from, or '' for the chat's own agent: opencode names its child session, another harness the call
 * that launched it.
 * @param {any} update
 * @returns {string}
 */
function subAgentOf(update) {
  const meta = update?._meta;
  const child = meta?.['opencode/child-session'];
  return String(child?.id ?? child ?? meta?.parentToolCallId ?? meta?.parentToolUseId ?? '');
}

module.exports = { subAgentOf };
