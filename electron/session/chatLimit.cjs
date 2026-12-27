// A chat whose turn ended on its harness's usage limit keeps that as chat meta ({at, resetsAt}): rows show Limited with the time left instead of an error, and the snooze menu offers until usage resets. Main sets it on every harness from the controller's limit and failure hooks and clears it when the chat starts work again.
'use strict';
const { addHook } = require('./hookChain.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { failureReason } = require('../../shared/failureReason.mjs');
const { limitOf } = require('../../shared/snooze.mjs');

/**
 * @param {object} o
 * @param {any} o.controller the ChatController whose hooks feed this
 * @param {() => { records?: Map<string, { meta?: any }>, patchMeta: (chatId: string, patch: Record<string, unknown>) => boolean } | null | undefined} o.chats main's chat store, once open
 * @param {(chatId: string) => number | null} o.resetAt when the chat's harness has its usage back (ms), null when not known
 * @param {() => number} [o.now]
 */
function attachChatLimit({ controller, chats, resetAt, now = () => clock.now() }) {
  /** @param {string} chatId @param {Record<string, unknown> | null} value */
  const write = (chatId, value) => {
    try {
      chats()?.patchMeta(chatId, { limited: value });
    } catch (error) {
      noteIgnored("record a chat's usage limit", error);
    }
  };
  /** @param {string} chatId @param {number | null | undefined} given */
  const hit = (chatId, given) => {
    let resetsAt = typeof given === 'number' && Number.isFinite(given) && given > 0 ? given : null;
    if (resetsAt === null)
      try {
        resetsAt = resetAt(chatId);
      } catch (error) {
        noteIgnored("read when a chat's usage limit lifts", error);
      }
    // every harness reports a limit more than once: the same limit keeps the time it was first hit
    const before = limitOf(chats()?.records?.get(chatId)?.meta?.limited);
    write(chatId, { at: before && before.resetsAt === resetsAt ? before.at : now(), resetsAt });
  };
  const clear = (/** @type {string} */ chatId) => {
    if (chats()?.records?.get(chatId)?.meta?.limited) write(chatId, null);
  };
  addHook(controller, 'onLimit', (/** @type {string} */ chatId, /** @type {{ resetsAt?: number | null } | undefined} */ info) =>
    hit(chatId, info?.resetsAt),
  );
  addHook(controller, 'onFailure', (/** @type {string} */ chatId, /** @type {{ signal?: unknown, message?: unknown }} */ failure) => {
    if (failureReason(/** @type {any} */ (failure)) === 'usage-limit') hit(chatId, null);
  });
  // the chat works again: whatever it meets next is told again
  addHook(controller, 'onStarting', (/** @type {{ chatId: string }} */ start) => clear(start.chatId));
  addHook(controller, 'onFinished', (/** @type {{ chatId: string, completed?: boolean, reported?: boolean }} */ e) => {
    if (e.completed && e.reported) clear(e.chatId);
  });
}

module.exports = { attachChatLimit };
