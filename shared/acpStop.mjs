// How an ACP prompt's end reads in the chat: the turn's status, and a short note when the reply was cut off or the
// harness ran into its usage limit. Shared by the thread's translator (live and replayed) and main's notification.

/**
 * Usage-limit and quota errors as basic harnesses word them (Gemini CLI, Claude over ACP, opencode, Goose, Kimi...).
 * A basic harness signs in on its own and has no account pool, so nothing switches: the chat says so instead.
 * These say the account is out until a reset or a top-up (opencode Zen's "5-hour usage limit reached", "Subscription
 * quota exceeded", "You have reached your monthly spending limit"): a retry soon fails the same way.
 */
const HARD_LIMIT_TEXT = [
  /usage limit/i,
  /quota (was |has been )?(exceeded|exhausted|reached)/i,
  /exhausted (your|the) .*quota/i,
  /exceeded (your|the) current quota/i,
  /exceeded_current_quota/i,
  /hit (your|the) (usage |weekly |daily |monthly |session )?limit/i,
  /spending limit/i,
  /credit balance is too low/i,
  /insufficient (credits|balance|quota)/i,
  /out of credits/i,
];

/** A rate limit: also how a short burst limit reads (opencode Zen's per-key limit asks for a retry in 60s). */
const RATE_LIMIT_TEXT = [/resource[_ ]exhausted/i, /rate[ -]?limit(ed| exceeded| reached)?\b/i, /too many requests/i];

/** Whether a failed prompt's error text says the harness hit its usage limit. */
export function isLimitError(text) {
  return isHardLimitError(text) || matches(RATE_LIMIT_TEXT, text);
}

/** Whether a limit error says the account is out until a reset or a top-up, not only that it went too fast. */
export function isHardLimitError(text) {
  return matches(HARD_LIMIT_TEXT, text);
}

/** @param {RegExp[]} list @param {unknown} text */
function matches(list, text) {
  const t = typeof text === 'string' ? text : '';
  return !!t && list.some((re) => re.test(t));
}

/**
 * A harness's own line saying its account ran out, sent as the reply's last line on a turn that otherwise ends normally
 * (Antigravity: "⚠ Individual quota reached. … Resets in 2h30m0s."). Only this lead: other prose naming a quota is the
 * model's, and a model's own quota ("You have exhausted your quota on this model") leaves the harness's other models.
 */
const QUOTA_NOTICE = /^⚠️? ?Individual quota reached\b/;
/** A harness's notice line is far shorter than this. */
const MAX_NOTICE = 2048;

/** The harness's own quota notice line that ends a reply, or null when it ends with none. */
export function quotaNoticeLine(text) {
  const lines = (typeof text === 'string' ? text : '').trim().split('\n');
  const last = lines[lines.length - 1].trim();
  return last && last.length <= MAX_NOTICE && QUOTA_NOTICE.test(last) ? last : null;
}

/** Whether a reply ends with a harness's own quota notice line. */
export const isQuotaNotice = (text) => quotaNoticeLine(text) !== null;

/** "Resets in", "reset after" and "retry in" lead a limit's wait. */
const RESET_LEAD = /\b(?:resets? (?:in|after)|retry in)\s+/i;
/** One part of a wait: "2h", "30m0s", "3 hours, and 5 minutes"; longer unit names before shorter ones. */
const WAIT_PART =
  /^(\d{1,9}(?:\.\d{1,12})?)\s*(milliseconds?|ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])(?:\s*,)?(?:\s*and)?\s*/i;
/** @param {string} unit */
function unitMs(unit) {
  const u = unit.toLowerCase();
  if (u === 'ms' || u.startsWith('milli')) return 1;
  if (u === 'm' || u.startsWith('mi')) return 60_000;
  if (u.startsWith('d')) return 86_400_000;
  if (u.startsWith('h')) return 3_600_000;
  return 1_000;
}
/** A reset further ahead than this is not believed. */
const MAX_RESET_WAIT_MS = 45 * 86_400_000;

/**
 * When a limit's words say it resets (ms), from a relative wait ("Resets in 2h30m0s", "Please retry in 45s") counted
 * from `at`; null when they name none, or one implausibly far.
 * @param {string | null | undefined} text @param {number} at
 */
export function limitResetAt(text, at) {
  const t = typeof text === 'string' ? text : '';
  const lead = RESET_LEAD.exec(t);
  if (!lead) return null;
  let rest = t.slice(lead.index + lead[0].length);
  let total = 0;
  let parts = 0;
  for (let p = WAIT_PART.exec(rest); p && parts < 6; p = WAIT_PART.exec(rest)) {
    total += Number(p[1]) * unitMs(p[2]);
    parts += 1;
    rest = rest.slice(p[0].length);
  }
  return parts && total > 0 && total <= MAX_RESET_WAIT_MS ? Math.round(at + total) : null;
}

/**
 * Whether an ACP turn's end is its harness's usage limit, and when its words say it resets (ms): the failure's limit
 * words, or the harness's own quota notice ending the reply, the reset read from those words or that one line only (the
 * reply's other prose may name waits of its own). A stop is none, and so is a chat on a machine: it ran out on that
 * machine's account, and going on by itself would pick a harness by this Mac's logins.
 * @param {{ stopReason?: string | null, error?: unknown, onMachine?: boolean }} end
 * @param {string | null | undefined} lastText the turn's reply
 * @param {number} at
 * @returns {{ resetsAt: number | null } | null}
 */
export function acpLimit(end, lastText, at) {
  if (end.stopReason === 'cancelled' || end.onMachine) return null;
  // the harness's own reading of its quota, from its quirks (electron/harness/acp/quirkHooks.cjs), before the words
  if (end.limit) return { resetsAt: end.limit.resetsAt ?? null };
  const words = isLimitError(end.error) ? stopErrorText(end.error) : null;
  const notice = quotaNoticeLine(lastText);
  return words || notice ? { resetsAt: limitResetAt([words, notice].filter(Boolean).join('\n'), at) } : null;
}

/** Stop reasons that end a reply before the agent finished it. */
const CUT_OFF = new Map([
  ['max_tokens', 'The reply was cut off: the harness reached its output limit for one reply. Ask it to continue.'],
  ['max_turn_requests', 'The reply was cut off: the harness reached its limit of model requests for one message. Ask it to continue.'],
]);

/** What to do about a provider that keeps failing, said after its error wherever the chat shows one (#1534). */
export const PROVIDER_NEXT_STEP =
  'Try again later, pick another model, or continue on another harness; check the provider account if it keeps failing.';

/**
 * A harness retrying its failing provider in silence (electron/harness/acp/providerErrors.cjs), as the `error`
 * notification with willRetry that Codex's own retries send: the thread's one retry banner for every harness.
 */
export function providerRetryError(threadId, turnId, label, error) {
  return { threadId, turnId, willRetry: true, error: { message: `${label}'s provider failed: ${error}. ${label} keeps retrying.` } };
}

/**
 * A turn's error as text, the one form a chat's records and the thread read: a Host sends `{ message }` on the wire (host/src/turnBridge.mjs), and records written before this kept it that way.
 * @param {unknown} error
 * @returns {string | null}
 */
export function stopErrorText(error) {
  if (error === null || error === undefined || error === '') return null;
  if (typeof error === 'string') return error;
  const message = /** @type {{ message?: unknown }} */ (error).message;
  return typeof message === 'string' && message ? message : JSON.stringify(error);
}

/**
 * An ACP prompt's end as the chat shows it.
 * @param {string | null | undefined} stopReason ACP's stop reason ('error' or none when the prompt failed)
 * @param {string | null | undefined} error the failure's text
 * @param {string | null | undefined} [providerError] the provider failure the harness was still retrying (electron/harness/acp/providerErrors.cjs)
 * @returns {{ status: 'completed' | 'interrupted' | 'failed', error: string | null, note: { kind: 'cutOff' | 'limit' | 'provider' | 'refusal', text: string } | null }}
 */
export function acpStop(stopReason, error, providerError = null) {
  // stopped while the harness retried a failing provider: the chat says why it got nowhere
  if (stopReason === 'cancelled' && providerError) {
    const text = `Stopped while the provider kept failing (${String(providerError).trim()}). ${PROVIDER_NEXT_STEP}`;
    return { status: 'interrupted', error: null, note: { kind: isLimitError(providerError) ? 'limit' : 'provider', text } };
  }
  if (stopReason === 'cancelled') return { status: 'interrupted', error: null, note: null };
  const failed = !stopReason || stopReason === 'error' || stopReason === 'refusal';
  // a usage limit is a note saying what to do, not the harness's raw error
  if (failed && isLimitError(error)) {
    const text = `The harness reached its usage limit (${String(error).trim()}). It has no other account to switch to: try again when the limit resets, or continue on another harness.`;
    return { status: 'failed', error: null, note: { kind: 'limit', text } };
  }
  // the agent's safety filter paused the chat: a note the panel's refusal card reads, not a raw error
  if (stopReason === 'refusal')
    return { status: 'failed', error: null, note: { kind: 'refusal', text: error || 'The agent refused to continue' } };
  const message = error || null;
  if (failed) return { status: 'failed', error: message, note: null };
  const cut = CUT_OFF.get(String(stopReason));
  return { status: 'completed', error: message, note: cut ? { kind: 'cutOff', text: cut } : null };
}
