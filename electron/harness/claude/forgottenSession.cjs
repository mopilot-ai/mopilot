// Claude sessions no message has started yet (ClaudeAdapter): whether one is gone, the folder one runs in, one kept or forgotten across a restart started fresh instead of resumed into "No conversation found", and a switch's record on its first message.
const { carryInputGuard } = require('../../session/contract/inputGuard.cjs');
const { withoutImagesMark } = require('../../../shared/handoffImages.mjs');

/**
 * The chat's session is gone: no message started it in this run (it is not registered fresh), no CLI holds it and no
 * transcript is on disk, so a resume would fail with "No conversation found" (#2502).
 * @param {any} adapter ClaudeAdapter
 * @param {{ key: string, id: string }} ref
 */
async function sessionGone(adapter, ref) {
  if (adapter.isFresh(ref.key) || adapter.api.isLive(ref.key)) return false;
  return !(await adapter.api.hasTranscript(ref.id));
}

/**
 * The folder a session runs in: the one it was created with, else the one its transcript names (read async), else the
 * one its chat always runs in (a session a restart forgot before its first message has neither).
 * @param {any} adapter ClaudeAdapter
 * @param {{ key: string, id: string }} ref
 * @returns {Promise<string | null>}
 */
async function sessionFolder(adapter, ref) {
  const chatId = adapter.chatOf?.(ref.key) ?? null;
  return adapter.sessions.get(ref.key)?.cwd || (await adapter.api.sessionCwd(ref.id)) || (chatId && adapter.workspaceOf(chatId)) || null;
}

/**
 * A session registered fresh (a new chat, a harness switch's new segment) is held only in memory until its first message
 * writes a transcript. A restart in between forgets it: the next turn resumes a session that never started, and the CLI
 * answers "No conversation found" on every message after. When the adapter holds no record of the session, no CLI runs
 * it, no transcript is on disk and the chat's folder is known without one (a bot's home, MoMo's workspace), it is
 * registered fresh again there. A chat whose folder only its transcript knew keeps resuming: its turn fails as before
 * rather than starting in a folder the chat never ran in.
 * @param {any} adapter ClaudeAdapter
 * @param {string} chatId
 * @param {{ key: string, id: string }} ref
 * @returns {Promise<boolean>} whether the session was registered fresh again
 */
async function startForgotten(adapter, chatId, ref) {
  const known = () => adapter.sessions.has(ref.key) || adapter.api.isLive(ref.key);
  if (known() || typeof adapter.api.hasTranscript !== 'function') return false;
  const cwd = adapter.workspaceOf(chatId);
  if (typeof cwd !== 'string' || !cwd) return false;
  if (await adapter.api.hasTranscript(ref.id)) return false;
  // a window registered it or a CLI started it while the transcript was looked for
  if (known()) return false;
  return adapter.registerSession(ref.key, { cwd });
}

/**
 * A session kept from an earlier run (freshSessions.cjs) is fresh unless the CLI took a message for it just before the
 * app quit: one with a transcript is resumed. Checked once, before its first turn here.
 * @param {any} adapter ClaudeAdapter
 * @param {{ key: string, id: string }} ref
 */
async function settleRestored(adapter, ref) {
  const sess = adapter.sessions.get(ref.key);
  if (!sess?.restored) return;
  const started = typeof adapter.api.hasTranscript === 'function' && (await adapter.api.hasTranscript(ref.id));
  // registered again or started while the transcript was looked for: that record is the newer
  if (adapter.sessions.get(ref.key) !== sess) return;
  adapter.sessions.set(ref.key, { ...sess, restored: false, fresh: !started });
  if (started) adapter.fresh.started(ref.key);
}

/**
 * The record of a harness switch (the segment's handoff, kept in the chat's file) on the first message of the session
 * it switched to, when that message does not carry it: a restart dropped the message that did, or the send failed
 * and the person sent another. A message that already carries it is left as it is.
 * @param {any} adapter ClaudeAdapter
 * @param {string} chatId
 * @param {string} key
 * @param {any} item the message
 */
function withHandoff(adapter, chatId, key, item) {
  const stored = adapter.sessions.get(key)?.fresh ? adapter.handoffOf(chatId, key) : null;
  // this message carries none of the earlier pictures the switch's own message sent again, so the record must not say it does
  const text = item.opts?.handoffImages?.length ? stored : withoutImagesMark(stored);
  const own = item.opts?.prefix;
  if (typeof text !== 'string' || !text || (typeof own === 'string' && (own.includes(text) || own.includes(stored)))) return item;
  return carryInputGuard(item, { ...item, opts: { ...item.opts, prefix: own ? `${text}\n\n${own}` : text } });
}

/**
 * Before a turn's send: a kept session settled, a forgotten one registered fresh in its chat's folder, and the
 * switch's record put on the session's first message. Returns the message to send.
 * @param {any} adapter ClaudeAdapter
 * @param {string} chatId
 * @param {{ key: string, id: string }} ref
 * @param {any} item
 */
async function beforeFirstSend(adapter, chatId, ref, item) {
  await settleRestored(adapter, ref);
  await startForgotten(adapter, chatId, ref);
  return withHandoff(adapter, chatId, ref.key, item);
}

/** A message started the session: it is no longer fresh, here or in the kept file. */
function markStarted(adapter, key, sess) {
  if (adapter.sessions.has(key)) adapter.sessions.set(key, { ...sess, fresh: false, forkFrom: null, restored: false });
  adapter.fresh.started(key);
}

module.exports = { sessionGone, sessionFolder, startForgotten, settleRestored, withHandoff, beforeFirstSend, markStarted };
