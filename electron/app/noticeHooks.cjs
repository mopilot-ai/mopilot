// The notifier's hooks that read main's other services: which chats are linked sessions, which are snoozed, and the attention feed being told of every notice.
'use strict';
const { linkedChildOf } = require('../session/orchestration/family.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isSnoozed } = require('../../shared/snooze.mjs');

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
    isMuted: (/** @type {string} */ chatId, /** @type {boolean} */ needs, /** @type {object | undefined} */ from) =>
      live.noticeMutes?.isMuted(chatId, needs, from) === true,
    soundOf: (/** @type {string} */ kind) => live.notifySounds?.of(kind),
    isSnoozed: (/** @type {string} */ chatId) => isSnoozed(live.chats?.records?.get(chatId)?.meta?.snooze),
    onHeard: (/** @type {string} */ kind, /** @type {string} */ chatId, /** @type {object} */ opts) =>
      live.attention?.heard(kind, chatId, opts),
  };
}

module.exports = { noticeHooks };
