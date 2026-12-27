// What a chat needs to know after a restart, written down as it happens: its queued messages and the turn that was running.
const path = require('node:path');
const { createCutOffTurns } = require('./cutOffTurns.cjs');
const { mainQueueJournal } = require('./queueJournal.cjs');

/**
 * @param {string} userData the folder that holds queued-messages.json and running-turns.json
 * @param {Parameters<typeof mainQueueJournal>[1] & { exitGate?: { passed: boolean } }} live
 * @param {() => any} controller the ChatController, once it exists
 * @param {(ref: any) => boolean} temporary whether a chat's native session is a temporary one
 */
function openRestartRecords(userData, live, controller, temporary) {
  const queue = mainQueueJournal(userData, live, controller, temporary);
  const turns = createCutOffTurns(path.join(userData, 'running-turns.json'), {
    elsewhere: (chatId) => controller().remote.owns?.(chatId) === true || temporary(controller().ref(chatId)),
    ending: () => live.exitGate?.passed === true,
  });
  return {
    /** A session patch: a changed queue is written, and a turn that starts or ends. */
    sessionPatch(p) {
      queue.sessionPatch(p);
      turns.sessionPatch(p);
    },
    /** At startup, once the controller exists: the last run's queued messages come back held, and each chat learns the turn that run cut off. */
    restoreInto(c) {
      queue.restoreInto(c);
      turns.restoreInto(c.state, (chatId) => live.chats.records.has(chatId) && !live.chatDeletion?.isDeleted(chatId));
    },
  };
}

module.exports = { openRestartRecords };
