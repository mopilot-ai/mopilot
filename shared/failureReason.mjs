// Why an agent could not answer, as one of a few reasons the fallback chain acts on (electron/session/fallbackMoves.cjs): the harness's own word where it gives one (Codex's `codexErrorInfo`, Claude Code's assistant `error`), else its message (an ACP agent has only that). Pure, so a Host can use it too.
import { isAuthText } from './acpAuth.mjs';
import { isHardLimitError, isLimitError } from './acpStop.mjs';
import { AUTH_FAILURE_TEXT, CONTEXT_FAILURE_TEXT } from './host/turnErrorCode.mjs';
import { LOGIN_REFUSED_SIGNAL, isLoginRefused } from './loginRefused.mjs';

/** @typedef {'usage-limit' | 'overload' | 'signed-out' | 'will-not-start' | 'model-gone' | 'other'} FailureReason */

export const FAILURE_REASONS = Object.freeze(
  /** @type {const} */ (['usage-limit', 'overload', 'signed-out', 'will-not-start', 'model-gone', 'other']),
);

/** How a Claude Code usage-limit error starts: the Agent SDK's `USAGE_LIMIT_ERROR_PREFIXES` (a test keeps the two equal). */
export const CLAUDE_USAGE_LIMIT_PREFIXES = Object.freeze([
  "You've hit your",
  "You've reached your",
  "You're out of usage credits",
  'Your org is out of usage · add funds to continue',
  'Your org is out of usage · contact your admin',
  "Your seat type doesn't include usage credits",
  "Your seat type doesn't include usage",
  'Your usage allocation has been disabled by your admin',
  "Your group's usage limit is set to $0",
  'Fable 5 requires usage credits',
  "You're out of extra usage",
  "Your seat type doesn't include extra usage",
]);

/**
 * What each harness's own word means. Codex: `codexErrorInfo`; Claude Code: `SDKAssistantMessageError`. A word that is not
 * here (an invalid request, `unknown`) says nothing, and the message decides. A Codex session budget is the user's own
 * cap, so going on elsewhere would get round it.
 * @type {Map<string, FailureReason>}
 */
const SIGNALS = new Map(
  /** @type {[string, FailureReason][]} */ ([
    ['usageLimitExceeded', 'usage-limit'],
    ['billing_error', 'usage-limit'],
    ['rateLimitExceeded', 'overload'],
    ['serverOverloaded', 'overload'],
    ['flexUnavailable', 'overload'],
    ['internalServerError', 'overload'],
    ['responseTooManyFailedAttempts', 'overload'],
    ['overloaded', 'overload'],
    ['server_error', 'overload'],
    ['unauthorized', 'signed-out'],
    ['authentication_failed', 'signed-out'],
    ['account_on_hold', 'signed-out'],
    ['verification_required', 'signed-out'],
    ['cloud_credential_error', 'signed-out'],
    [LOGIN_REFUSED_SIGNAL, 'signed-out'],
    ['model_not_found', 'model-gone'],
    ['sessionBudgetExceeded', 'other'],
    ['contextWindowExceeded', 'other'],
    ['cyberPolicy', 'other'],
    ['sandboxError', 'other'],
    ['activeTurnNotSteerable', 'other'],
    ['threadRollbackFailed', 'other'],
    ['badRequest', 'other'],
    ['max_output_tokens', 'other'],
  ]),
);

const OVERLOAD =
  /\boverloaded(_error)?\b|\b(529|503|502)\b.{0,40}(unavailable|overloaded|gateway|error)|(error|status)\W{0,3}(529|503|502)\b|service unavailable|bad gateway|internal server error|\bserver_error\b|server is (busy|overloaded)|at capacity/i;
const MODEL_GONE =
  /model\b.{0,60}\b(not found|not available|unavailable|does not exist|not supported|no longer|deprecated|retired)|no such model|unknown model|model_not_found|issue with the selected model/i;
/**
 * The agent itself did not come up: its binary would not spawn, or it never finished its handshake. The words of a start
 * that failed on the user's own input (a deleted attachment, a folder that is gone) match none of these.
 */
const NOT_STARTING =
  /\bspawn .{1,300}? E(NOENT|ACCES|NOEXEC|PERM)\b|Failed to spawn Claude Code process|Claude Code (native binary|executable) not found|\bdidn[’']t start: |Codex took too long to start|\b(initialize|session\/new)\b.{0,20}timed out/i;

/** What an adapter puts before the harness's own words. */
const WRAPPER = /^\s*(?:(?:API|Internal) [Ee]rror:\s*)+/;

/** @param {string} text */
const isClaudeUsageLimit = (text) => {
  const said = text.replace(WRAPPER, '');
  return CLAUDE_USAGE_LIMIT_PREFIXES.some((p) => said.startsWith(p));
};

/** @param {string} text @param {'turn' | 'start'} phase @returns {FailureReason} */
function ofText(text, phase) {
  if (!text) return 'other';
  if (CONTEXT_FAILURE_TEXT.test(text)) return 'other';
  if (isHardLimitError(text) || isClaudeUsageLimit(text)) return 'usage-limit';
  if (isAuthText(text) || AUTH_FAILURE_TEXT.test(text) || isLoginRefused(text)) return 'signed-out';
  if (OVERLOAD.test(text)) return 'overload';
  // a rate limit that names no used-up quota is a pause
  if (isLimitError(text)) return 'overload';
  if (MODEL_GONE.test(text)) return 'model-gone';
  // a process that never came up: only said of a start, since a turn's own tool errors name missing files too
  return phase === 'start' && NOT_STARTING.test(text) ? 'will-not-start' : 'other';
}

/**
 * @param {object} failure
 * @param {unknown} [failure.signal] the harness's own word: a string, or Codex's one-key object
 * @param {unknown} [failure.message] the failure's text
 * @param {'turn' | 'start'} [failure.phase] `start`: the message never reached the agent
 * @returns {FailureReason}
 */
export function failureReason({ signal, message, phase = 'turn' }) {
  const text = typeof message === 'string' ? message : '';
  const record = signal && typeof signal === 'object' ? /** @type {Record<string, any>} */ (signal) : null;
  const word = typeof signal === 'string' ? signal : record ? Object.keys(record)[0] : undefined;
  // Claude Code calls a used-up plan a rate limit too: its words say which
  if (word === 'rate_limit') return isHardLimitError(text) || isClaudeUsageLimit(text) ? 'usage-limit' : 'overload';
  const known = word === undefined ? undefined : SIGNALS.get(word);
  if (known) return known;
  // Codex's connection failures carry the upstream's HTTP status; a 403 is also how a policy or a region is refused
  const status = record && word !== undefined ? record[word]?.httpStatusCode : undefined;
  if (status === 401) return 'signed-out';
  if (status === 403) return 'other';
  if (status === 429 || status >= 500) return 'overload';
  return ofText(text, phase);
}

/** A provider's explicit exhausted-plan code may be inside a generic HTTP 400 or 429 envelope. Never infer quota from a number. */
const QUOTA_CODE =
  /^(?:usage_limit_reached|usage_limit_exceeded|insufficient_quota|workspace_(?:owner|member)_(?:usage_limit_reached|credits_depleted))$/;

/** Read only the error's own fields, not nested or echoed request data. @param {unknown} message */
function providerEnvelope(message) {
  if (typeof message !== 'string') return null;
  const from = message.indexOf('{');
  const to = message.lastIndexOf('}');
  if (from < 0 || to < from || to - from > 8192) return null;
  try {
    const root = JSON.parse(message.slice(from, to + 1));
    return root.error && typeof root.error === 'object' ? root.error : root;
  } catch {
    return null;
  }
}

/** @param {unknown} signal @param {unknown} message */
export function usageLimitFailure(signal, message) {
  const payload = providerEnvelope(message);
  const record = signal && typeof signal === 'object' ? /** @type {Record<string, any>} */ (signal) : null;
  const status = record ? Object.values(record)[0]?.httpStatusCode : undefined;
  if (status === 401 || status === 403) return false;
  return (
    failureReason({ signal, message: payload ? payload.message : message }) === 'usage-limit' ||
    ((signal == null || signal === 'failed' || signal === 'badRequest' || signal === 'rate_limit' || status === 400 || status === 429) &&
      QUOTA_CODE.test(payload?.code ?? payload?.type ?? ''))
  );
}

/** A typed failure with no quota note yet. The same item id is used by live and saved transcripts, so a refresh does not duplicate it. @param {any} turn */
export function usageLimitNote(turn) {
  if (turn?.status !== 'failed' || typeof turn.id !== 'string' || !turn.error) return null;
  const { codexErrorInfo, code, message, additionalDetails } = turn.error;
  if (
    !(
      usageLimitFailure(codexErrorInfo ?? code, message) ||
      (typeof additionalDetails === 'string' && usageLimitFailure(codexErrorInfo ?? code, additionalDetails))
    ) ||
    (Array.isArray(turn.items) && turn.items.some((/** @type {any} */ item) => item?.type === 'statusNote' && item.kind === 'limit'))
  )
    return null;
  return { type: 'statusNote', id: `usage-limit-${turn.id}`, kind: 'limit', text: 'Usage limit reached.' };
}

/** @type {Record<FailureReason, string>} how the chat says it after the harness's name */
const PHRASES = {
  'usage-limit': 'reached its usage limit',
  overload: 'is overloaded',
  'signed-out': 'is signed out',
  'will-not-start': 'couldn’t start',
  'model-gone': 'no longer has this model',
  other: 'couldn’t answer',
};

/** "Codex is overloaded". @param {string} label @param {string} reason */
export const failurePhrase = (label, reason) =>
  reason === 'near-limit'
    ? `${label} is nearly at its usage limit`
    : `${label} ${PHRASES[/** @type {FailureReason} */ (reason)] ?? PHRASES.other}`;
