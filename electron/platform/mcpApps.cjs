// Whether this process draws MCP Apps cards, which is what it tells a server: true only in the desktop app, with its mcp.apps switch on.
const { isEnabled } = require('./flags.cjs');
const { uiCapability } = require('../../shared/mcpApps.mjs');

/** @type {{ observe: (chatId: string, turnId: string, item: any, thread?: string) => unknown, noteStructured: (callId: string, value: unknown) => void } | null} */
let cards = null;

/** Main opens the cards (electron/mcpApps/wiring.cjs); a Host or a helper process never does. */
function drawCards(/** @type {typeof cards} */ service) {
  cards = service;
}

const drawsCards = () => cards !== null && isEnabled('mcp.apps');

/**
 * A harness finished an item: the cards look at it.
 * @param {string} chatId @param {any} turnId @param {any} item
 * @param {string} [thread] Codex's own thread, which a sub-agent's item comes from
 */
function observeItem(chatId, turnId, item, thread) {
  if (item) void cards?.observe(chatId, turnId, item, thread);
}

/** Claude Code's structured content for one tool_use, which its transcript item does not carry. */
function noteStructured(/** @type {any} */ message) {
  const value = message?.type === 'user' ? message.mcp_meta?.structured_content : null;
  const block = value && Array.isArray(message.message?.content) ? message.message.content.find((b) => b?.type === 'tool_result') : null;
  if (block) cards?.noteStructured(block.tool_use_id, value);
}

/** The part of a client's capabilities that says so, or nothing. */
const declaredCapability = () => (drawsCards() ? uiCapability() : {});

module.exports = { drawCards, drawsCards, declaredCapability, observeItem, noteStructured };
