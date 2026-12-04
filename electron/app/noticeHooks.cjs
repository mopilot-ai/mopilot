// The notifier's hooks that read main's other services: which chats are linked sessions, and the attention feed being told of every notice.
'use strict';
const { linkedChildOf } = require('../session/orchestration/family.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** @param {any} live */
function noticeHooks(live) {
  const linked = linkedChildOf(live);
  return {
    isLinkedChild(/** @type {string} */ chatId) {
      try {
        return !!linked(chatId);
      } catch (error) {
        noteIgnored('look up whether a chat is a linked session', error);
        return false;
      }
    },
    onHeard: (/** @type {string} */ kind, /** @type {string} */ chatId, /** @type {object} */ opts) =>
      live.attention?.heard(kind, chatId, opts),
  };
}

module.exports = { noticeHooks };
