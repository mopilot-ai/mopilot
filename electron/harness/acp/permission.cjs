// Native ACP tool permissions remain separate from form questions, including the own-tool and Full access allow-once policies; a
// chat kept apart from the coding side (MoMo's) has every native tool refused without a card (acp/isolation.cjs).
const { inbound } = require('../../../shared/secretInbound.cjs');
const crypto = require('node:crypto');
const { isSageToolCall, isForeignSageCall, allowOnce } = require('./clientMethods.cjs');
const { refusal } = require('./isolation.cjs');
const { allOwnAttachments } = require('../../platform/ownAttachmentRead.cjs');
const { acpModeControl } = require('../../../shared/acpMode.mjs');
const { anchorOf } = require('../quirks/index.cjs');

/** The chat's current mode is one its harness's quirks anchor at Full access (an unknown mode is not). */
function inFullAccess(host, chat) {
  const mode = acpModeControl(chat.state)?.current;
  return !!mode && anchorOf(host.quirksOf?.(chat.harness), mode) === 'full';
}

/** @param {any} host @param {any} chat @param {any} params @param {{ withdrawn?: Promise<void> }} [context] */
function requestPermission(host, chat, params, context) {
  const options = Array.isArray(params.options) ? params.options : [];
  // another chat's MoPilot tools are never reachable from this one: refused without a card (#2311, #2302)
  if (isForeignSageCall(params.toolCall, chat.serverName)) return refusal(options);
  // MoPilot's own tools are authorized in their handlers, so the harness's card is skipped
  if (isSageToolCall(params.toolCall, chat.serverName)) {
    const o = allowOnce(options);
    if (o) return { outcome: { outcome: 'selected', optionId: o.optionId } };
  }
  // MoMo's chats use MoMo's tools only: the harness's own shell, file and web tools are refused, never asked about
  if (chat.isolated) return refusal(options);
  // reading a file this chat's own message attached (a pasted text, a sent picture) is what the message asked for
  const o = params.toolCall?.kind === 'read' ? allowOnce(options) : null;
  if (o) {
    const files = (params.toolCall.locations ?? []).map((/** @type {any} */ l) => l?.path);
    const own = (/** @type {string} */ file) => host.ownAttachment?.(chat.key, file) ?? false;
    return allOwnAttachments(own, files).then((ok) =>
      ok ? { outcome: { outcome: 'selected', optionId: o.optionId } } : escalate(host, chat, params, context, options),
    );
  }
  return escalate(host, chat, params, context, options);
}

/** What is left once MoPilot has not answered the ask itself: refused when nothing is running, allowed in Full access, else the person's card. @param {any} host @param {any} chat @param {any} params @param {{ withdrawn?: Promise<void> } | undefined} context @param {any[]} options */
function escalate(host, chat, params, context, options) {
  if (!chat.prompting) {
    // a harness whose turn is still working after its prompt answered (opencode's background shells) asks from that
    // turn: the ask is refused without a card, but it is not an unattended harness the user must be told about
    if (!host.quirksOf?.(chat.harness)?.lateWork) host.unattended(chat, 'permission');
    return { outcome: { outcome: 'cancelled' } };
  }
  // Full access asks no one: an agent that still asks in its full mode (a safety check) is allowed once without a card. A mode
  // switch (an agent's plan to accept, as claude-acp's ExitPlanMode) or a question the agent asks (quirks.isQuestion) is the user's choice, never an approval Full access stands in for
  if (params.toolCall?.kind !== 'switch_mode' && !host.quirksOf?.(chat.harness)?.isQuestion?.(params) && inFullAccess(host, chat)) {
    const o = allowOnce(options);
    if (o) return { outcome: { outcome: 'selected', optionId: o.optionId } };
  }
  const warning = host.quirksOf?.(chat.harness)?.securityWarning?.(options) ?? null;
  const requestId = `acpperm-${++host.permSeq}-${crypto.randomUUID().slice(0, 8)}`;
  void host.items.flush?.(chat.key); // the turn may wait here long: what it did so far goes to disk now
  return new Promise((resolve) => {
    host.perms.set(requestId, { key: chat.key, resolve: (/** @type {any} */ answer) => resolve(inbound.reply(params, answer)) });
    // an agent that settled the ask itself takes its card back (opencode's own server, harness/opencode/native)
    context?.withdrawn?.then(() => {
      if (!host.perms.delete(requestId)) return;
      resolve({ outcome: { outcome: 'cancelled' } });
      host.emitEvent({ key: chat.key, kind: 'permissionCancelled', requestId });
    });
    host.emitEvent(
      inbound.value({
        key: chat.key,
        kind: 'permission',
        requestId,
        turnId: chat.prompting.turnId,
        toolCall: params.toolCall ?? null,
        options,
        // the harness's own one-line warning on a risky option (its quirks read it)
        ...(warning ? { warning } : {}),
      }),
    );
  });
}

module.exports = { requestPermission };
