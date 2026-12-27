// A chat's handoff history file goes with the chat: the keeper (session/handoffHistory.cjs) is told when the chat is deleted.
const { addHook } = require('../session/hookChain.cjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: chatDeletion, handoffHistory
 */
function wireHandoffHistory({ live }) {
  addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string }} */ receipt) => {
    // the chat is deleted either way: a file that can't be removed now does not fail the deletion
    live.handoffHistory
      .remove(receipt.chatId)
      .catch((/** @type {unknown} */ error) => noteIgnored("remove a deleted chat's handoff history", error));
  });
}

module.exports = { wireHandoffHistory };
