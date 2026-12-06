// What a harness's quirks add to a turn without the adapter naming the harness: the usage limit its words or errors say (with
// the plan's upgrade page), replies that arrive after the turn ended, a compaction's stale context total, the instructions a new
// session is started with, and a message its terminal-only commands must not reach the model as.

/** The session/update kinds that are the agent talking, which a harness may keep sending after its turn ended. */
const REPLY_KINDS = new Set(['agent_message_chunk', 'agent_thought_chunk']);

/**
 * The turn a session update belongs to: the one prompting, else (a harness that keeps working after it, or whose replies
 * can come late) the one that last ended.
 * @param {any} q the harness's quirks @param {any} chat @param {any} update
 */
function turnOf(q, chat, update) {
  if (chat.prompting) return chat.prompting.turnId;
  if (!chat.lastTurnId) return null;
  // what of a harness's work after its prompt opens no turn of its own (a child's update, a setting: acp/lateWork.cjs) is
  // the turn that last ended, never an unattended harness
  if (q?.lateWork) return chat.lastTurnId;
  return q?.lateReplies && REPLY_KINDS.has(update?.sessionUpdate) ? chat.lastTurnId : null;
}

/** A reply chunk that is the harness's own quota notice is kept on the running prompt, whose end then carries the limit. */
function noteReply(/** @type {any} */ q, /** @type {any} */ chat, /** @type {any} */ update, /** @type {number} */ at) {
  if (typeof q?.limitOf !== 'function' || !chat.prompting || update?.sessionUpdate !== 'agent_message_chunk') return;
  const text = update.content?.type === 'text' ? update.content.text : null;
  const limit = q.limitOf(text, at);
  if (limit) chat.prompting.limit = limit;
}

/** A failed prompt's error that is the harness's quota is kept on the run, as a quota notice in its reply is. */
function noteFailure(/** @type {any} */ q, /** @type {any} */ run, /** @type {string} */ error, /** @type {number} */ at) {
  const limit = typeof q?.limitOf === 'function' ? q.limitOf(error, at) : null;
  if (limit) run.limit = limit;
}

/**
 * The usage limit a turn ended on, when its quirks read one from the reply or the error: when it resets and where to upgrade.
 * @param {any} q @param {any} chat @param {any} run @param {string | null} error @param {number} at
 * @returns {{ resetsAt: number | null, upgradeUri?: string } | null}
 */
function limitOf(q, chat, run, error, at) {
  const found = run.limit ?? (typeof q?.limitOf === 'function' && error ? q.limitOf(error, at) : null);
  return found ? { resetsAt: found.resetsAt ?? null, ...(chat.tier?.upgradeUri ? { upgradeUri: chat.tier.upgradeUri } : {}) } : null;
}

/** The words a failed prompt is shown with: its quirks' reading of the harness's error. */
const failureWords = (/** @type {any} */ q, /** @type {string} */ error) =>
  typeof q?.failureWords === 'function' ? q.failureWords(error) : error;

/**
 * A compaction's own usage_update carries the total from before it: the chat's context number is unknown until the next
 * prompt reports a new one, never the old. Returns the state to publish, or null.
 * @param {any} q @param {any} chat @param {any} run
 */
function afterCompaction(q, chat, run) {
  if (!q?.staleUsageAfterCompact || !run.compact) return null;
  const size = chat.state?.usage?.size ?? null;
  const usage = { used: null, size };
  chat.state = { ...chat.state, usage };
  return { usage };
}

/** The text of a prompt's first text block, where a slash command would be. */
const firstText = (/** @type {any[]} */ blocks) => blocks.find((b) => b?.type === 'text' && !b.annotations)?.text;

/** Throw when the message starts with a command its harness doesn't serve over ACP (it would reach the model as plain text). */
function assertSendable(/** @type {any} */ q, /** @type {any[]} */ blocks) {
  const why = typeof q?.refuseText === 'function' ? q.refuseText(firstText(blocks)) : null;
  if (why) throw new Error(why);
}

/** `session/new`'s extra `_meta`: the chat's instructions as the harness takes them. @returns {object | null} */
function newSessionMeta(/** @type {any} */ q, /** @type {any} */ agent, /** @type {unknown[]} */ layers) {
  return typeof q?.newSessionMeta === 'function' ? q.newSessionMeta({ init: agent.init, layers }) : null;
}

/** What the host adds to a turn's end for its quirks: the usage limit it ended on, and that a compaction's context total is stale (published as state too). */
function endFields(
  /** @type {any} */ host,
  /** @type {any} */ chat,
  /** @type {any} */ run,
  /** @type {boolean} */ cancelled,
  /** @type {string | null} */ error,
) {
  chat.lastTurnId = run.turnId;
  const q = host.quirksOf(chat.harness);
  const limit = cancelled ? null : limitOf(q, chat, run, error, host.now());
  const stale = afterCompaction(q, chat, run);
  if (stale) host.emitEvent({ key: chat.key, kind: 'state', state: stale });
  return { ...(limit ? { limit } : {}), ...(stale ? { compacted: true } : {}) };
}

/** session/new, with the chat's instructions as the harness takes them (quirks.newSessionMeta) instead of in a prompt. */
function newSession(/** @type {any} */ host, /** @type {any} */ chat, /** @type {any} */ agent, /** @type {object} */ params) {
  const meta = newSessionMeta(host.quirksOf(chat.harness), agent, [chat.note]);
  chat.appended = !!meta;
  return agent.request('session/new', { ...params, ...(meta ? { _meta: meta } : {}) });
}

/** The plan a session reported (quirks.tierOf), kept on the chat for the usage-limit note's upgrade page. */
function noteTier(/** @type {any} */ host, /** @type {any} */ chat, /** @type {any} */ res) {
  chat.tier = host.quirksOf(chat.harness)?.tierOf?.(res) ?? chat.tier ?? null;
}

/**
 * How a saved session is reopened: session/load where it is offered, session/resume where it is the only way or the quirks
 * say it was measured to work beside load.
 * @returns {'session/resume' | 'session/load'}
 */
function reopenMethod(host, chat, caps) {
  return caps.resume && (!caps.loadSession || host.quirksOf(chat.harness)?.preferResume) ? 'session/resume' : 'session/load';
}

module.exports = {
  reopenMethod,
  endFields,
  newSession,
  noteTier,
  turnOf,
  noteReply,
  noteFailure,
  limitOf,
  failureWords,
  afterCompaction,
  assertSendable,
  newSessionMeta,
  firstText,
};
