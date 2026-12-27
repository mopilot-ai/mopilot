// Wires the sent pictures' keeper (platform/chatPictures.cjs): the controller keeps a message's pasted pictures before any adapter sees them, a deleted chat's folder goes, and a Codex fork of a chat shares its pictures until it is deleted too (#5183).
const path = require('node:path');
const { createChatPictures } = require('../platform/chatPictures.cjs');
const { createPastedTexts } = require('../platform/pastedTexts.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isMomoMeta } = require('../../shared/momoChat.mjs');
const { toRendererSegment } = require('../platform/chats.cjs');
const { wireHandoffHistory } = require('./handoffHistoryWiring.cjs');
const { wireSecrets } = require('./secretsWiring.cjs');

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: controller, chats, codex, chatDeletion
 * @param {string} o.userData the app's data folder
 * @param {{ setOwnAttachment: (rule: (chatId: string, ids: string[], file: string) => Promise<boolean>) => unknown }} [o.claude] Claude Code, which asks before a Read
 */
function wireChatPictures({ live, userData, claude }) {
  // a missing service would leave pictures never removed or forks never linked: startup opens the chat deletion and the threads first
  if (!live.codex || !live.chatDeletion) throw new Error('Chat pictures need the thread fork hook and the chat deletion opened first');
  // a pasted text file (fs:savePastedText) is kept with the chat it was sent in, as a picture is
  const pastedTexts = createPastedTexts({ root: () => path.join(userData, 'pasted-text') });
  const pictures = createChatPictures({ root: () => path.join(userData, 'chat-pictures'), pasted: (file) => pastedTexts.owns(file) });
  live.controller.pictures = pictures;
  // an agent's Read of a file this chat's own message kept needs no card; of another chat's file it does (Claude Code and ACP agents alike)
  claude?.setOwnAttachment((chatId, ids, file) => pictures.owns(chatId, ids, file));
  if (live.acpHost)
    live.acpHost.ownAttachment = (/** @type {string} */ key, /** @type {string} */ file) =>
      pictures.owns(live.controller.chatOf(key), [key], file);
  // a chat's pictures are filed under its id; a fork's parent thread may be a later segment of a chat that switched harness
  const chatOf = (/** @type {string} */ thread) => {
    for (const [id, record] of live.chats.records)
      if (!isMomoMeta(record.meta) && record.segments.some((/** @type {any} */ s) => toRendererSegment(s).nativeId === thread)) return id;
    return thread;
  };
  // the parent's own pictures, and those of any chat the parent is itself a fork of (a fork of a fork names the first chat's paths)
  addHook(live.codex, 'onFork', (/** @type {string} */ parent, /** @type {string} */ fork) =>
    pictures.share(chatOf(parent), fork, [parent, chatOf(parent)]),
  );
  addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string, nativeKeys: string[] }} */ receipt) => {
    // the chat is deleted either way: pictures that can't be removed now do not fail the deletion
    pictures
      .remove(receipt.chatId, [receipt.chatId, ...receipt.nativeKeys])
      .catch((error) => noteIgnored("remove a deleted chat's pictures", error));
  });
  // the history file a switch writes for an agent without MoPilot's tools goes with the chat too
  wireHandoffHistory({ live });
  // what a person gave a chat in secret: its tool, cards and files (app/secretsWiring.cjs)
  wireSecrets({ live, userData });
  return pictures;
}

module.exports = { wireChatPictures };
