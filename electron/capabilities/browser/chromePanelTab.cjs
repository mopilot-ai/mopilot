// Hands a side-panel message's exact Chrome tab, and the tabs it mentions, to its stable chat before sending the message, or reports a visible degraded outcome without reopening a URL.
const { messageOf, noteIgnored } = require('../../ignored.cjs');
const { browserHandoffMessage } = require('../../../shared/chromeHandoff.mjs');
const { PANEL_MENTION_CAPABILITY } = require('../../chrome-extension/src/protocol.mjs');

/** How many mentioned tabs one message hands over (the extension offers no more: chrome-extension/src/panelMentionTabs.mjs). */
const MAX_MENTIONED = 5;

/** A tab handoff carries only trusted extension metadata; page titles never become instructions. */
function panelTabOf(tab) {
  if (!tab || typeof tab !== 'object') return null;
  if (!Number.isSafeInteger(tab.id) || tab.id < 0 || typeof tab.grant !== 'string' || !/^[\da-f-]{36}$/.test(tab.grant)) return null;
  return { id: tab.id, grant: tab.grant };
}

/** Keep the tab marker last so the transcript can display it separately from the user's words. */
function withNote(text, note) {
  return browserHandoffMessage(note, text);
}

/** The grants for the tabs a message mentions, as the extension offered them (never more than it may). */
function mentionedOf(mentions) {
  if (!Array.isArray(mentions)) return [];
  const seen = new Set();
  const out = [];
  for (const tab of mentions.slice(0, MAX_MENTIONED)) {
    const target = panelTabOf(tab);
    if (!target || seen.has(target.id)) continue;
    seen.add(target.id);
    out.push({ ...target, owner: tab.owner });
  }
  return out;
}

/**
 * Moves one tab the extension granted into the chat's tab group; throws a line the person can read when it cannot.
 * `mention`: a tab the message only mentions, which needs the extension to say it hands mentions over.
 */
async function adoptOne(live, chatId, tab, target, deadline, mention) {
  const service = live.chromeRelay;
  const snapshot = () => live.controllerPlans?.snapshot(chatId);
  const plan = snapshot();
  const key = plan?.key;
  if (!target) throw new Error('Update the MoPilot Chrome extension, then send again from this page.');
  if (service?.kind !== 'extension' || plan?.plan?.bu !== 'mopilot-chrome')
    throw new Error('This chat uses a different Chrome connection. Its own tools must request access to this existing tab.');
  if (tab.owner && tab.owner !== chatId && live.sessions?.running(tab.owner))
    throw new Error('Another chat is working in this tab. Stop it before moving the tab.');
  const link = await service.relay.connect(chatId);
  if (live.chromeRelay !== service || snapshot()?.key !== key || snapshot()?.plan?.bu !== 'mopilot-chrome')
    throw new Error('The chat changed its browser connection while the page was being connected.');
  if (mention && !link.can?.(PANEL_MENTION_CAPABILITY))
    throw new Error('Update the MoPilot Chrome extension, then send again from this page.');
  if (tab.owner && tab.owner !== chatId && live.sessions?.running(tab.owner))
    throw new Error('Another chat is working in this tab. Stop it before moving the tab.');
  // Expire native effects before the transport can report a timeout to the model and person.
  const wait = Math.max(1, Math.floor(link.commandMs - Math.min(1000, link.commandMs / 10)));
  const expires = Math.min(Date.now() + wait, deadline);
  if (expires <= Date.now()) throw new Error('This message took too long to prepare. Send it again from this page.');
  const owned = await link.send('session.adopt', [{ ...target, deadline: expires }]);
  const hostTab =
    typeof owned?.membership === 'string' && owned.membership
      ? service.tabs.list(chatId).find((t) => t.backend.tabId === target.id && t.backend.membership === owned.membership)
      : null;
  if (
    !hostTab ||
    live.chromeRelay !== service ||
    service.relay.link(chatId) !== link ||
    snapshot()?.key !== key ||
    snapshot()?.plan?.bu !== 'mopilot-chrome'
  )
    throw new Error('The page left this chat while it was being connected.');
  return { target: { tabId: target.id, hostId: hostTab.id, membership: owned.membership }, hostTab, owned };
}

/**
 * @param {any} live main's current controller plans and Chrome service
 * @param {string} chatId stable MoPilot chat id @param {string} text composed panel message @param {any} tab the panel's own tab
 * @param {number} [deadline] @param {any[]} [mentions] the tabs the message mentions, each as the extension granted it
 */
async function preparePanelTab(live, chatId, text, tab, deadline = Infinity, mentions = []) {
  const picks = mentionedOf(mentions);
  if (!tab && !picks.length) return { text, warning: null };
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let selected;
  if (tab) {
    try {
      const { target, hostTab } = await adoptOne(live, chatId, tab, panelTabOf(tab), deadline, false);
      selected = target;
      notes.push(
        `[Use the existing Chrome tab ${target.tabId} with Chrome tools. With the Browser plugin, find the existing tabs.list entry whose providerTabId is ${JSON.stringify(hostTab.id)} and use that entry's plugin id. Preserve its page state; do not open its URL in another tab.]`,
      );
    } catch (error) {
      const original = messageOf(error).replace(/^Chrome refused session\.adopt: /, '');
      const reason = /session\.adopt.*not a command/.test(original)
        ? 'Update the MoPilot Chrome extension, then send again from this page.'
        : original;
      warnings.push(`The page could not be connected to this chat. ${reason}`);
      notes.push(
        `[Chrome tab handoff failed: ${reason} Do not reopen this URL or substitute a new tab. Explain what needs to change before you can use this existing page.]`,
      );
    }
  }
  // A mentioned tab joins the chat's group and is named for the agent; it never becomes the selected tab (the panel's own
  // stays that, chosen when this message's turn starts). One that cannot join stays what it was: words in the message.
  const joined = [];
  let missed = 0;
  for (const pick of picks) {
    try {
      const { hostTab } = await adoptOne(live, chatId, pick, panelTabOf(pick), deadline, true);
      joined.push(`tab ${pick.id} (providerTabId ${JSON.stringify(hostTab.id)})`);
    } catch (error) {
      noteIgnored('share a mentioned Chrome tab', error);
      missed++;
    }
  }
  if (joined.length)
    notes.push(
      `[The user also shared these existing Chrome tabs, mentioned in the message: ${joined.join(', ')}. Use them with Chrome tools like the tab above, and with the Browser plugin by providerTabId. Preserve their page state; do not open their URLs in another tab.]`,
    );
  if (missed) warnings.push(`${missed === 1 ? 'A mentioned tab' : `${missed} mentioned tabs`} could not be shared with this chat.`);
  return {
    text: notes.length ? withNote(text, notes.join(' ')) : text,
    warning: warnings.length ? warnings.join('\n') : null,
    ...(selected ? { target: selected } : {}),
  };
}

/** A queued message changes selection only when its own native dispatch begins, never during the preceding turn. */
function selectPanelTab(live, chatId, item) {
  const target = item?.opts?.chromePanelTab;
  if (target === undefined) return;
  const service = live.chromeRelay;
  const tab = service?.tabs
    ?.list(chatId)
    .find((t) => t.id === target?.hostId && t.backend.tabId === target?.tabId && t.backend.membership === target?.membership);
  if (!tab || !target?.membership || service.kind !== 'extension' || live.controllerPlans?.snapshot(chatId)?.plan?.bu !== 'mopilot-chrome')
    throw new Error(
      'This page is no longer available to this chat. Remove this retained message from the queue and send again from that page’s side panel.',
    );
  service.tabs.select(chatId, tab.id);
}

module.exports = { preparePanelTab, panelTabOf, withNote, selectPanelTab };
