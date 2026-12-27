// A native Claude permission reply settles only the live process that still owns its request; and the asks MoPilot answers itself: its own tools, and reading a file this chat's own message kept.
const { clock } = require('../../platform/ports/clock.cjs');
const { planApproval } = require('./sessionOptions.cjs');
const { afterReports } = require('./fullAccessAsks.cjs');
const { autoAllow } = require('../../capabilities/mcp/sdkMcp.cjs');
const { allOwnAttachments } = require('../../platform/ownAttachmentRead.cjs');

/** Capture the request's native lifetime before its callback can restore plan mode or resume the SDK. */
function planPermissionReply({ state, lifetime, s, toolName, options, requestId, finish }) {
  const sent = s.sent;
  return (result) => {
    if (
      toolName === 'ExitPlanMode' &&
      result?.behavior === 'allow' &&
      !options?.agentID &&
      !options?.signal?.aborted &&
      lifetime.active(s) &&
      s.sent === sent
    )
      state.emit({ key: s.key, kind: 'planAccepted', requestId });
    finish(planApproval(toolName, result, s.restoreMode));
  };
}

function replyPermission(state, requestId, result) {
  for (const s of state.sessions.values()) {
    const resolve = s.perms.get(requestId);
    if (!resolve) continue;
    s.perms.delete(requestId);
    s.lastActive = clock.now();
    resolve(result);
    return true;
  }
  return false;
}

/**
 * The answer to a tool's ask: one of MoPilot's own tools (`sageTools`) is allowed, and so is a Read of a file this chat's own
 * message kept (a pasted text or a picture: `own` asks the keeper); anything else is `ask()`, the person's card.
 * @param {{ ownAttachment: (chatId: string, ids: string[], file: string) => Promise<boolean> }} state
 * @param {any} s the session (its sageTools and chatId)
 * @param {string} key
 * @param {string} toolName
 * @param {any} input
 * @param {() => any} ask
 */
function answerOrAsk(state, s, key, toolName, input, ask) {
  const own = (/** @type {string} */ file) => state.ownAttachment(s.chatId, [key], file);
  const mine = s.sageTools && autoAllow(s.sageTools, toolName, input);
  if (mine) return mine;
  const judge = () => afterReports(s, toolName, ask);
  if (toolName !== 'Read') return judge();
  return allOwnAttachments(own, [input?.file_path]).then((ok) => (ok ? { behavior: 'allow', updatedInput: input } : judge()));
}

module.exports = { replyPermission, planPermissionReply, answerOrAsk };
