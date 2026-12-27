// "Chrome tab" in the composer: the user picks one of the tabs they have open in Chrome for the message they are writing. They pick it on the extension's own page (chromeTabRequest.cjs), so MoPilot learns about that one tab only.
const { noteIgnored } = require('../../ignored.cjs');
const { OURS, giveBack, holdsDrafts, startDraft } = require('./chromeTabDrafts.cjs');

/** Why no tab can be picked now; the composer says it, with the way to fix it (src/store/chromePick.ts). @typedef {'off' | 'none' | 'setup' | 'closed' | 'update' | 'other' | 'first' | 'failed'} PickBlock */
/** What a request that could not be made says about Chrome. @type {Record<string, PickBlock>} */
const WHY = { not_connected: 'closed', unsupported: 'update' };

/**
 * @param {{ chromeRelay?: any, controllerPlans?: any }} live main's Chrome service and the chats' controller plans, read at each call
 */
function createChromeTabPick(live) {
  /** @param {string | null} chatId @param {string | undefined} kind @returns {PickBlock | null} */
  const blocked = (chatId, kind) => {
    const now = chatId ? live.controllerPlans?.snapshot(chatId) : live.controllerPlans?.fresh(kind);
    const bu = now?.plan.bu;
    if (bu && bu !== OURS) return 'other';
    const service = live.chromeRelay;
    if (service?.kind !== 'extension') return 'off';
    if (!bu) return service.toolsOn() ? 'none' : 'off';
    const { paired, connected } = service.relay.status();
    if (connected && !service.tabs.shares.capable()) return 'update';
    if (!connected && !paired) return 'setup';
    if (chatId) return null;
    // a chat not started yet has no connection that would start a closed Chrome, and its agent needs the chrome_* tools to use the tab, or ask for it
    if (!connected) return 'closed';
    return now.tools.some((/** @type {string} */ name) => name.startsWith('chrome_')) ? null : 'first';
  };
  return {
    /**
     * Opens the page in Chrome and waits for the user. `later`: the chat has not started and this extension holds no tab for one that has not, so its agent asks
     * for the tab once the message is sent. `open`: a page is open for this chat already, and it came forward. None of them: the user picked nothing.
     * @param {string | null} chatId @param {string | undefined} kind the harness a chat not started yet will run on
     * @param {string} draft what holds the tab for the window's new chat (chromeTabDrafts.cjs draftOf)
     * @returns {Promise<{ tab?: import('./chromeTabRequest.cjs').PickedTab, later?: true, open?: true, why?: PickBlock }>}
     */
    async pick(chatId, kind, draft) {
      const why = blocked(chatId, kind);
      if (why) return { why };
      const { shares } = live.chromeRelay.tabs;
      if (!chatId && !holdsDrafts(shares.relay)) return { later: true };
      const holder = chatId ?? draft;
      try {
        if (shares.chats().includes(holder))
          return shares.coming(holder) || (await shares.show(holder)) ? { open: true } : { why: 'failed' };
        if (!chatId) startDraft(shares, holder);
        const { tab } = await shares.pick(holder);
        return tab ? { tab } : {};
      } catch (error) {
        noteIgnored('ask the user to pick a Chrome tab', error);
        return { why: WHY[/** @type {any} */ (error).code] ?? 'failed' };
      }
    },
    /** Whether the user picks a new chat's tab at once; else its agent asks for it once the message is sent. */
    atOnce: () => holdsDrafts(live.chromeRelay?.tabs.shares?.relay),
    /** @param {string} holder a chat, or a window's draft */
    cancel: (holder) => live.chromeRelay?.tabs.shares?.cancel(holder) === true,
    /** The chip of a picked tab is gone from the message. @param {string} held the browser host's id of the tab */
    giveBack: async (held) => (live.chromeRelay?.tabs.shares ? giveBack(live.chromeRelay.tabs.shares, held) : false),
  };
}

module.exports = { createChromeTabPick };
