// What a mopilot://chat/<id> link does in main: the app window comes forward and is told which chat to show. It only ever navigates, so it needs no switch: nothing is sent, run or drafted.
const { parseChatLink } = require('../../shared/deepLink.mjs');
const { bringForward } = require('./quickActionLinks.cjs');

/**
 * The handler for a chat link; false for any other link, so the next opener can take it.
 * @param {{ readyMainWindow: () => Promise<Parameters<typeof bringForward>[0]> }} deps
 */
function createChatLinkOpener({ readyMainWindow }) {
  return async (/** @type {string} */ url) => {
    const id = parseChatLink(url);
    if (!id) return false;
    bringForward(await readyMainWindow(), 'open-chat-link', id);
    return true;
  };
}

module.exports = { createChatLinkOpener };
