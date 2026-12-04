// What a mopilot://settings/connections… link does in main: the app window comes forward and is told what the link asks for (shared/connectionLink.mjs), which it only ever prefills. The link itself is never logged: it may carry a pairing code.
const { parseConnectionLink } = require('../../shared/connectionLink.mjs');
const { bringForward } = require('./quickActionLinks.cjs');

/**
 * The handler for a connections link; false for any other link, so the next opener can take it.
 * @param {{ readyMainWindow: () => Promise<Parameters<typeof bringForward>[0]> }} deps
 */
function createConnectionLinkOpener({ readyMainWindow }) {
  return async (/** @type {string} */ url) => {
    const link = parseConnectionLink(url);
    if (!link) return false;
    bringForward(await readyMainWindow(), 'connections-link', link);
    return true;
  };
}

module.exports = { createConnectionLinkOpener };
