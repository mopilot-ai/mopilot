// Gives a chat the command line started its own access before its first message can run: written to the chat's own saved settings (never the user's default), and for an agent over ACP set on its live session, or refused when no known mode is low enough.
const { saveMeta } = require('../../shared/metaSave.mjs');
const { ROW_OF_ANCHOR } = require('../../shared/acpMode.mjs');
const { applyLinkedPermission } = require('../harness/acp/linkedSettings.cjs');

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services (chats, controller, acpHost)
 * @param {string} o.chatId the chat just made
 * @param {{ family: string, basic?: string | null }} o.kind
 * @param {string} o.cwd the folder it runs in
 * @param {{ permission: string, created?: (chatId: string) => void, got?: (row: string) => void }} o.cap `permission`: the row the chat gets;
 *   `created`: told the chat's id as soon as it exists (a start that fails after it removes the chat); `got`: told the row the chat ended on
 * @returns {Promise<void>}
 */
async function giveOwnAccess({ live, chatId, kind, cwd, cap }) {
  cap.created?.(chatId);
  const config = live.chats.records.get(chatId)?.meta?.config ?? {};
  if (!saveMeta(live.chats, chatId, { config: { ...config, permission: cap.permission } }))
    throw new Error('The chat’s permissions could not be saved.');
  if (!kind.basic) return void cap.got?.(cap.permission);
  // an agent over ACP keeps its mode on its session: set it now, before the first prompt, or refuse (code permission_unknown)
  const key = live.controller.ref(chatId).key;
  const chat = await live.acpHost.ensure(key, { cwd, chatId });
  const mode = await applyLinkedPermission(live.acpHost, chat, cap.permission);
  const anchor = live.acpHost.quirksOf(chat.harness)?.anchors?.[String(mode)];
  cap.got?.(/** @type {Record<string, string>} */ (ROW_OF_ANCHOR)[anchor] ?? cap.permission);
}

module.exports = { giveOwnAccess };
