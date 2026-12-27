// The Chrome tabs picked for a message that is not sent yet: a new chat's wait under an id of its window until the message starts the chat, and one whose chip goes is the user's again.
const { noteIgnored } = require('../../ignored.cjs');
const { DRAFT_CHAT, TAB_DRAFT_CAPABILITY } = require('../../chrome-extension/src/protocol.mjs');
const { tabMentions } = require('../../../shared/tabMentions.mjs');
const { withTimeout } = require('./hostUtil.cjs');

/** The controller whose connection to Chrome is MoPilot's own (shared/controllerPlan.mjs): only it hands a tab over. */
const OURS = 'mopilot-chrome';
/** How long a message waits for Chrome to hand its tabs over. It goes without one that takes longer, which joins the chat when Chrome gets to it. */
const HAND_OVER_MS = 5000;
/** What holds the tabs picked for a window's new chat, in a chat's place, here and in the extension. @param {number} window the id of the window's page */
const draftOf = (window) => `new:${window}`;
/** Whether an id is a new chat's rather than a chat's. @param {string} id */
const isDraft = (id) => DRAFT_CHAT.test(id);

/** Whether the connected extension can hold a tab for a chat that has not started, and let go of one tab alone. @param {any} relay */
const holdsDrafts = (relay) => relay?.peer?.can?.(TAB_DRAFT_CAPABILITY) === true;

/**
 * A window's first pick for its new chat: what an earlier run of the app held under the same id (it ended without a word) is the user's again, so they can pick
 * that tab too. What this run holds stays, also when the extension's worker restarted and took the draft's connection with it.
 * @param {any} shares the Chrome host's requests (chromeTabRequest.cjs) @param {string} draft
 */
function startDraft(shares, draft) {
  if (!shares.host.list(draft).length && !shares.relay.link(draft)) shares.relay.disconnect(draft);
}

/**
 * The tab a chip names while no message has gone out with it: Chrome's id of it, and the chat or draft that has it. By the id the pick gave the chip, as the
 * host's own changes when the extension's worker restarts.
 * @param {any} shares @param {string} held @returns {{ chatId: string, id: number } | null}
 */
function waiting(shares, held) {
  for (const [chatId, picked] of shares.picked)
    for (const [id, pick] of picked) if (pick.held === held && tabIn(shares, chatId, id)) return { chatId, id };
  return null;
}
/** @param {any} shares @param {string} chatId @param {number} id */
const tabIn = (shares, chatId, id) => shares.host.list(chatId).find((/** @type {any} */ t) => t.backend.tabId === id);

/**
 * Calls `back` once the extension is there again: its worker restarts, or the user quit Chrome. Nothing asks for the connection meanwhile: that would open a page
 * in Chrome, and so start one the user quit.
 * @param {any} relay @param {() => void} back
 */
const whenBack = (relay, back) => (relay.peer?.open ? back() : void relay.once('peer', back));

/**
 * The user took a picked tab's chip out of their message: the tab is theirs again, as soon as the extension is there to let go of it. False when a message went out
 * with it (it is the chat's then), or it went already.
 * An extension that can't let go of one tab lets go of the chat, when that has no other tab and neither a turn nor a request runs in it; else the chat's idle wait does.
 * @param {any} shares @param {string} held
 */
async function giveBack(shares, held) {
  const found = waiting(shares, held);
  if (!found) return false;
  const { host, relay } = shares;
  if (!relay.peer?.open) {
    whenBack(relay, () => letGo(shares, held));
    return true;
  }
  const { chatId, id } = found;
  shares.picked.get(chatId).delete(id);
  if (holdsDrafts(relay))
    try {
      const link = await relay.connect(chatId);
      await link.send('session.release', [{ id }], { membership: tabIn(shares, chatId, id)?.backend.membership });
    } catch (error) {
      // it closed meanwhile, or Chrome went away: what is left of it goes as an idle chat's tabs do
      noteIgnored('give a picked Chrome tab back', error);
    }
  else if (host.list(chatId).length === 1 && !host.busy(chatId) && !shares.open.has(chatId)) {
    host.forget(chatId);
    return true;
  }
  host.idleFor(chatId, shares.waits(chatId) || host.idleMs);
  return true;
}

/** giveBack, for a caller that does not wait for it. @param {any} shares @param {string} held */
const letGo = (shares, held) => void giveBack(shares, held).catch(noteIgnored.bind(null, 'give a picked Chrome tab back'));

/**
 * Another machine or the cloud took a message, with the title and address of its tabs alone: the tabs stayed on this Mac, and are the user's again.
 * @param {{ chromeRelay?: any } | undefined} live main's Chrome service @param {string} text the message as the user wrote it
 */
function tabsGoBack(live, text) {
  const shares = live?.chromeRelay?.tabs.shares;
  if (shares) for (const { held } of tabMentions(text)) if (held) letGo(shares, held);
}

/**
 * The user's message names tabs they picked before its chat started: each goes from the window's draft to the chat. One that can't (Chrome went away, or the chat
 * drives another connection to it) is the user's again, and its chip keeps the title and address alone (TabRequests.sent).
 * @param {{ controllerPlans?: any }} live the chats' controller plans @param {any} shares @param {string} chatId @param {string} text
 */
async function takeDrafts(live, shares, chatId, text) {
  const named = tabMentions(text).flatMap(({ held }) => (held && isDraft(waiting(shares, held)?.chatId ?? '') ? [held] : []));
  if (!named.length) return;
  const ours = live.controllerPlans?.snapshot(chatId)?.plan.bu === OURS;
  const work = async () => {
    // its worker may be restarting as the message goes
    if (ours) await new Promise((back) => whenBack(shares.relay, () => back(null)));
    for (const held of new Set(named)) await (ours && holdsDrafts(shares.relay) ? handOver(shares, chatId, held) : giveBack(shares, held));
  };
  await withTimeout(work(), HAND_OVER_MS, () => noteIgnored('hand a new chat its Chrome tabs in time', new Error('Chrome is slow')));
}

/** @param {any} shares @param {string} chatId @param {string} held */
async function handOver(shares, chatId, held) {
  const found = waiting(shares, held);
  if (!found) return;
  try {
    await shares.take(chatId, { id: found.id, from: found.chatId });
    shares.picked.get(found.chatId).delete(found.id);
  } catch (error) {
    noteIgnored('hand a new chat the Chrome tab picked for it', error);
    await giveBack(shares, held);
  }
}

module.exports = { OURS, HAND_OVER_MS, draftOf, isDraft, holdsDrafts, startDraft, giveBack, tabsGoBack, takeDrafts };
