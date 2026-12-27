// Native ACP updates keep each session's settings current, then record and publish its live turn.
const { acpStateUpdate } = require('../../../shared/acpSessionState.mjs');
const { isForeignSageCall } = require('./clientMethods.cjs');
const { FOREIGN_REFUSAL, STALE_REFUSAL, isStaleOwnCall } = require('./staleServers.cjs');
const { acpPromptSuggestion } = require('./promptSuggestions.cjs');
const hooks = require('./quirkHooks.cjs');
const { providerRecovered } = require('./providerErrors.cjs');
const { clock } = require('../../platform/ports/clock.cjs');
const { lateTurnOf, closeLate, QUIET_MS } = require('./lateWork.cjs');
const { inbound } = require('../../../shared/secretInbound.cjs');

/** Updates that say a prompt is getting somewhere: its reply, its thinking or its tools, not its settings. */
const PROGRESS = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']);
function recordSessionUpdate(host, chat, raw, meta) {
  if (!raw || typeof raw !== 'object') return;
  // the history an agent replays when it reopens a session is dropped (record): nothing of it is held for the next reply
  for (const update of chat.loading ? [inbound.value(raw)] : inbound.acp(chat.key, raw)) record(host, chat, update, meta);
  // a reply that joined the turn before it (quirks lateReplies) has no end of its own: what it holds comes once it is quiet
  clock.clearTimeout(chat.quiet);
  if (chat.prompting || chat.late) return;
  chat.quiet = clock.setTimeout(() => endLate(host, chat), QUIET_MS);
  chat.quiet.unref?.();
}
/** A turn ends: text held back as the possible start of a secret was none, and is recorded now. */
function flushHeldText(host, chat) {
  for (const update of inbound.acpEnd(chat.key)) record(host, chat, update);
}
/**
 * What the agent did since its last prompt is over (it went quiet, the next prompt begins, a Stop, the chat closes): the text
 * still held, then the late turn's end, if one is open. A running prompt's text stays held: its value may still come whole.
 * @param {any} host @param {any} chat @param {string} [stopReason] @param {string | null} [error]
 */
function endLate(host, chat, stopReason = 'end_turn', error = null) {
  if (!chat.prompting) flushHeldText(host, chat);
  clock.clearTimeout(chat.quiet);
  closeLate(host, chat, stopReason, error);
}
function record(host, chat, update, meta) {
  // what a turn changed in the chat's folder, from an agent that knows (opencode's own server): kept as the turn's diff
  if (update.sessionUpdate === 'turn_diff') return recordDiff(host, chat, update);
  if (update.sessionUpdate === 'turn_input') return recordInput(host, chat, update);
  const normalize = host.quirksOf(chat.harness)?.normalizeUpdate;
  if (typeof normalize === 'function') update = normalize(update, meta);
  if (!update || typeof update !== 'object') return;
  const standard = update.sessionUpdate === 'prompt_suggestions_update';
  const legacy = update.sessionUpdate === 'session_info_update' && update._meta && Object.hasOwn(update._meta, 'promptSuggestions');
  if (standard || legacy) {
    const suggestion = acpPromptSuggestion(update);
    const run = chat.prompting;
    // An old offer can cross the next prompt in transit. Only accept it after that prompt's own reply has arrived.
    if (suggestion !== undefined && !chat.loading && !chat.isolated && (!run || run.receipt?.received))
      host.emitEvent({ key: chat.key, kind: 'promptSuggestion', turnId: run?.turnId ?? null, text: suggestion });
    if (standard) return;
    // Preserve other session metadata while keeping the prediction out of the transcript.
    const { promptSuggestions, ...meta } = update._meta;
    update = { ...update, _meta: meta };
  }
  const next = acpStateUpdate(chat.state, update);
  if (next) Object.assign((chat.state ??= {}), next);
  // history the agent replays on session/load; the thread shows it from the transcript
  if (chat.loading) return;
  const kind = update.sessionUpdate;
  // the agent changed the mode itself (leaving plan mode): that is the chat's mode now
  if (kind === 'current_mode_update' && !chat.reapplying && typeof update.currentModeId === 'string')
    host.items.append(chat.key, { t: 'mode', modeId: update.currentModeId, at: host.now() });
  // the model reached for another chat's MoPilot tool server (an agent that shares MCP servers across sessions,
  // #2311, #2302): the turn is stopped, and the call shows as refused rather than as this chat's own. A name this chat's own
  // earlier session had (a reopened or switched-back chat's model repeating its history) is only shown as failed: the agent
  // has no such tool now, and nothing of another chat was reached (#5919)
  if (kind === 'tool_call' && isForeignSageCall(update, chat.serverName)) {
    const stale = isStaleOwnCall(update, chat);
    if (!stale) host.cancel(chat.key);
    update = { ...update, status: 'failed', rawOutput: stale ? STALE_REFUSAL : FOREIGN_REFUSAL };
  }
  const quirks = host.quirksOf(chat.harness);
  hooks.noteReply(quirks, chat, update, host.now());
  // work a harness does after its prompt answered is a turn of its own (acp/lateWork.cjs); a reply that comes after its
  // turn ended (a harness's schedule or subagent) joins the turn it belongs to
  const turnId = lateTurnOf(host, chat, update, quirks, () => endLate(host, chat)) ?? hooks.turnOf(quirks, chat, update);
  if (PROGRESS.has(kind)) providerRecovered(chat.prompting);
  if (!turnId && (kind === 'tool_call' || kind === 'tool_call_update')) host.unattended(chat, 'tool call');
  host.items.appendUpdate(chat.key, { t: 'update', turnId, update, at: host.now() });
  host.emitEvent({ key: chat.key, kind: 'update', turnId, update });
}

function recordDiff(host, chat, update) {
  const turnId = chat.prompting?.turnId;
  if (!turnId || chat.loading || typeof update.diff !== 'string') return;
  host.items.append(chat.key, { t: 'diff', turnId, diff: update.diff, at: host.now() });
  host.emitEvent({ key: chat.key, kind: 'diff', turnId, diff: update.diff });
}

/** The agent's own id for the message the running turn started with (acp/nativeFork.cjs cuts at it). */
function recordInput(host, chat, update) {
  const turnId = chat.prompting?.turnId;
  if (turnId && !chat.loading && typeof update.messageId === 'string')
    host.items.append(chat.key, { t: 'input', turnId, messageId: update.messageId, at: host.now() });
}

module.exports = { recordSessionUpdate, flushHeldText, endLate };
