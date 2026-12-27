// Work a harness does after its prompt answered (quirks lateWork: opencode 2.x's finished background shell wakes the session): each burst is a turn of its own, ended when it goes quiet, before the next prompt, on Stop and when the chat closes.
const crypto = require('node:crypto');
const { clock } = require('../../platform/ports/clock.cjs');
const { subAgentOf } = require('../../../shared/acpSpeaker.cjs');

/** How long late work may go quiet, with no call of its own still running, before its turn ends. */
const QUIET_MS = 15_000;
/** The updates that are the agent working: a late turn opens only on one of these. */
const WORK = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']);
const DONE = new Set(['completed', 'failed']);
const OPEN = new Set(['pending', 'in_progress']);

/**
 * The turn a late update belongs to, opening one for work that begins with no prompt running; null when the update is not
 * late work (a prompt runs, the harness has no lateWork, no turn ended yet, or it is a child's or a setting's with no late turn open).
 * @param {any} host the AcpHost @param {any} chat @param {any} update @param {any} q the harness's quirks
 * @param {() => void} quiet ends it when it went quiet
 * @returns {string | null}
 */
function lateTurnOf(host, chat, update, q, quiet) {
  if (!q?.lateWork || chat.prompting || !chat.lastTurnId) return null;
  // a background child's own update belongs to the turn that launched it
  const own = !subAgentOf(update);
  let run = chat.late;
  if (!run) {
    if (!own || !WORK.has(update.sessionUpdate)) return null;
    run = chat.late = { turnId: `late-${crypto.randomUUID()}`, calls: new Set(), timer: null };
    // a start with no message, marked late: a Host journals the turn and its viewers draw it; the session controller and a
    // viewer's queue leave it alone (it is no message of the person's)
    host.emitEvent({ key: chat.key, kind: 'turnStart', turnId: run.turnId, cwd: chat.cwd, late: true });
  }
  const id = update.toolCallId;
  if (own && typeof id === 'string' && (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')) {
    // a call is open once it says so (a new call is pending until told otherwise); an update that names no status opens nothing
    if (DONE.has(update.status)) run.calls.delete(id);
    else if (OPEN.has(update.status) || (update.sessionUpdate === 'tool_call' && update.status == null)) run.calls.add(id);
  }
  clock.clearTimeout(run.timer);
  const timer = clock.setTimeout(() => {
    // a call of its own still running is work, not quiet: its next update arms the timer again
    if (!run.calls.size) quiet();
  }, QUIET_MS);
  timer.unref?.();
  run.timer = timer;
  return run.turnId;
}

/**
 * Close the chat's late turn, if one is open: its end record, and a `turnEnd` marked `late` (no prompt's turn: the session
 * controller and a Host's MoMo ledger leave it alone). Its text comes first: endLate (acp/sessionUpdates.cjs) calls this.
 * @param {any} host @param {any} chat @param {string} stopReason @param {string | null} error
 */
function closeLate(host, chat, stopReason, error) {
  const run = chat.late;
  if (!run) return;
  chat.late = null;
  clock.clearTimeout(run.timer);
  chat.lastTurnId = run.turnId;
  host.items.append(chat.key, { t: 'end', turnId: run.turnId, stopReason, ...(error ? { error } : {}), at: host.now() });
  host.emitEvent({ key: chat.key, kind: 'turnEnd', turnId: run.turnId, stopReason, error, late: true });
}

module.exports = { lateTurnOf, closeLate, QUIET_MS };
