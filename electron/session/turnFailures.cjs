// What the ChatController tells of a turn that failed and of a message that did not start, as each harness says it: the hooks the limit continuation and the fallback order listen on (limitContinue.cjs). The shared ControllerEvents extends this.
const { ControllerNames } = require('./controllerNames.cjs');
const { claudeResultText } = require('../../shared/claudeResult.mjs');
const { stopErrorText } = require('../../shared/acpStop.mjs');

class ControllerFailures extends ControllerNames {
  /** A running turn is failing, with the harness's own signal or words. @param {string} _chatId @param {{ signal?: unknown, message?: unknown }} _failure */
  onFailure(_chatId, _failure) {
    /* hooked by limitContinue.cjs */
  }

  /** A message is about to start, before its pending switch is read. @param {{ chatId: string, item: any }} _start */
  onStarting(_start) {
    /* hooked by limitContinue.cjs */
  }

  /** A message did not start and waits in the queue. @param {{ chatId: string, item: any, error?: string, unstopped: () => void }} _failed */
  onStartFailed(_failed) {
    /* hooked by limitContinue.cjs */
  }

  /** A Codex turn completed: a used-up quota, and any failure with its `codexErrorInfo`. @param {string} chatId @param {any} turn */
  codexTurnReported(chatId, turn) {
    const error = turn?.status === 'failed' ? turn.error : null;
    if (turn?.error?.codexErrorInfo === 'usageLimitExceeded') /** @type {any} */ (this).onLimit(chatId);
    if (error) this.onFailure(chatId, { signal: error.codexErrorInfo, message: error.message });
  }

  /**
   * An ACP prompt ended: its usage limit, and any failure in the agent's words.
   * @param {string} chatId @param {object | null} limit @param {{ status: string }} stop @param {{ error?: unknown, stopReason?: string }} e
   */
  acpTurnReported(chatId, limit, stop, e) {
    if (limit) /** @type {any} */ (this).onLimit(chatId, limit);
    if (e.stopReason !== 'cancelled' && stop.status === 'failed') this.onFailure(chatId, { message: stopErrorText(e.error) });
  }

  /** A Claude Code reply: its text is the turn's last words, and the `error` it carries is how the turn is failing. @param {any} r the chat's runtime @param {any} m @param {string} text */
  claudeReplied(r, m, text) {
    if (text) r.lastText = text;
    r.failure = m.error ? { signal: m.error, message: text } : null;
  }

  /** A Claude Code turn's last result. @param {string} chatId @param {any} r @param {any} m @param {boolean} failed */
  claudeResulted(chatId, r, m, failed) {
    if (failed && !r.interrupted && !r.silent) this.onFailure(chatId, r.failure ?? { message: claudeResultText(m) });
    r.failure = null;
    /** @type {any} */ (this).end(chatId, { outcome: failed ? 'failed' : 'completed', reported: true });
  }
}

module.exports = { ControllerFailures };
