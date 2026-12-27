// The user's Chrome's tab ids for a chat: Chrome's own numbers in, the browser host's ids underneath, and what a refusal says when a tab is not in the chat's group.
const { ToolError } = require('../contract/registry.cjs');

/** How a tab the chat does not have reaches it: the two ways that work today (the panel's message admits the page, a drag joins the group). */
const SHARE_TAB = "To share a page, open MoPilot's side panel on it and send a message there, or drag its tab into this chat's tab group.";

/**
 * @param {{ list: (chatId: string) => any[], shares?: { capable: () => boolean } | null }} tabs the browser host for Chrome (chromeHost.cjs)
 */
function createChromeIds(tabs) {
  /** chat id -> host tab id -> Chrome tab id, for every tab of the chat seen so far */
  const ids = new Map();
  /** The Chrome tab ids of every tab of the chat seen so far, by host tab id. */
  const known = (/** @type {string} */ chatId) => {
    let m = ids.get(chatId);
    if (!m) ids.set(chatId, (m = new Map()));
    for (const t of tabs.list(chatId)) if (Number.isInteger(t.backend.tabId)) m.set(t.id, t.backend.tabId);
    return m;
  };
  /** The host tab id for a Chrome tab id of this chat's group; undefined for none given. */
  const hostTab = (/** @type {string} */ chatId, /** @type {any} */ tabId) => {
    if (tabId === undefined || tabId === null) return undefined;
    const t = tabs.list(chatId).find((x) => x.backend.tabId === tabId);
    if (!t) {
      // a connected extension that can ask lets the agent ask the user for the tab (chromeTabRequest.cjs)
      const ask = tabs.shares?.capable?.() ? ' Or call request_tab to ask the user to share one.' : '';
      throw new ToolError(
        `No tab ${String(tabId)} in this chat's tab group. Call tabs_context_mcp to list them. ${SHARE_TAB}${ask}`,
        'bad_args',
      );
    }
    return t.id;
  };
  /** The Chrome tab id of a host tab id (the host's own when Chrome has not named the tab yet). */
  const chromeTab = (/** @type {string} */ chatId, /** @type {string} */ hostId) => known(chatId).get(hostId) ?? hostId;
  // a script's tabs.get(id) gives its id as text
  const fromScript = (/** @type {string} */ chatId, /** @type {any} */ id) =>
    hostTab(chatId, typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id);
  return { known, hostTab, chromeTab, scriptIds: { in: fromScript, out: chromeTab } };
}

module.exports = { createChromeIds, SHARE_TAB };
