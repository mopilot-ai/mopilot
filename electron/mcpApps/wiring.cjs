// Opens MCP Apps in main: the saved cards under <userData>/mcp-apps, the three sources, and what tells them a gateway tool answered, a turn ended or a chat was deleted.
const path = require('node:path');
const { CardStore } = require('./store.cjs');
const { McpApps } = require('./service.cjs');
const { gatewaySource, claudeSource, codexSource } = require('./sources.cjs');
const { pages } = require('./page.cjs');
const { drawCards, drawsCards } = require('../platform/mcpApps.cjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * @param {{ live: any, userData: string, broadcastAll: (channel: string, ...args: any[]) => void,
 *   gateway: { upstreams: { on: (name: string, fn: (e: any) => void) => unknown } }, permission: (chatId: string) => string | null,
 *   addHook: (target: any, name: string, hook: (...args: any[]) => unknown) => void,
 *   projectOf?: (chatId: string) => Promise<string | null> }} o
 *   permission: the chat's permission mode from main's session settings; projectOf: the chat's folder
 */
function openMcpApps({ live, userData, broadcastAll, gateway, permission, addHook, projectOf }) {
  const ref = (/** @type {string} */ chatId) => {
    try {
      return live.controller.ref(chatId);
    } catch (error) {
      noteIgnored("read a chat's agent for its cards", error);
      return null;
    }
  };
  const store = new CardStore({
    dir: path.join(userData, 'mcp-apps'),
    isDeleted: (chatId) => live.chatDeletion?.isDeleted(chatId) === true,
    // a chat main keeps no record of, or a temporary Codex thread, is not kept on disk either
    isEphemeral: (chatId) => !live.chats?.records.has(chatId) || live.codex?.meta?.get(ref(chatId)?.id)?.ephemeral === true,
  });
  const service = new McpApps({
    store,
    pages,
    sources: { gateway: gatewaySource(live), claude: claudeSource(live), codex: codexSource(live, projectOf) },
    enabled: drawsCards,
    changed: (chatId) => broadcastAll('mcpApps:changed', { chatId }),
    chat: {
      ref,
      remote: (chatId) => live.controller?.remote?.owns?.(chatId) === true,
      // a Claude sub-agent's tool_use, or an item from a Codex thread another thread spawned
      subagent: (chatId, callId, thread) =>
        live.controller?.isSubagentCall?.(chatId, callId) === true || (!!thread && live.controller?.requestThread?.(thread) !== thread),
      permission,
    },
  });
  gateway.upstreams.on('appAnswer', (e) => service.answered(e));
  drawCards(service);
  pages.onRelease = (owner) => service.releaseOwner(owner);
  if (live.controller) addHook(live.controller, 'onFinished', (/** @type {{ chatId: string }} */ e) => service.turnEnded(e.chatId));
  if (live.chatDeletion)
    addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string }} */ receipt) => service.forget(receipt.chatId));
  return service;
}

module.exports = { openMcpApps };
