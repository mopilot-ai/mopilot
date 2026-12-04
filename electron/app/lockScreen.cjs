// Lock Screen triage of this Mac's own chats (behind phone.lockScreenTriage), composed over the live app: the sealed card blob a "needs you" push carries (naming the exact card version, with text only where the phone's details switch is on), and the lookup of that card when the phone answers it from the notification.
'use strict';
const { cardOf } = require('../capabilities/browser/chromePanelCards.cjs');
const { versionOf } = require('../capabilities/browser/chromePanelEpoch.cjs');
const os = require('node:os');
const { folderRules } = require('./lockScreenFolder.cjs');
const { pushSettingsFor } = require('../remote/pushSettingsOps.cjs');
const { createSodiumPrimitives } = require('../platform/sodiumPrimitives.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const { lockFacts } = require('../../shared/lockScreenHold.mjs');
const { acpFormCardId } = require('../../shared/panelCardIds.mjs');
const { createCardPush, cardFresh } = require('../../shared/remote/cardPush.mjs');
const { chatRef } = require('../../shared/remote/ref.mjs');
const { LOCK_TRIAGE_FLAG, CARD_PUSH_PAD_BYTES } = require('../../shared/remote/pushSettings.mjs');

/** How many cards' first telling is remembered. */
const REMEMBERED = 500;

/**
 * @param {object} o
 * @param {any} o.live main's live services (controller, remote)
 * @param {(chatId: string, approval: any) => string} o.agentOf how a card names the chat's agent
 * @param {(chatId: string) => boolean} o.reachable a chat phones may read (never MoMo's)
 * @param {() => string} [o.machineName] this computer's name as a phone shows it (the host name's first label)
 * @param {(chatId: string) => Promise<string | null>} o.cwdOf the chat's folder (session/chatProject.cjs): edits and commands are judged against it
 * @param {() => boolean} [o.enabled]
 * @param {import('../../shared/remote/crypto.mjs').Primitives} [o.prim]
 * @param {() => number} [o.now]
 */
function createLockScreen({
  live,
  agentOf,
  reachable,
  machineName = () => os.hostname().split('.')[0],
  cwdOf,
  enabled = () => isEnabled(LOCK_TRIAGE_FLAG),
  prim = createSodiumPrimitives(),
  now = Date.now,
}) {
  const cards = createCardPush(prim);
  const stateOf = (/** @type {string} */ chatId) => live.controller.state.get(chatId);
  const approvalsOf = (/** @type {string} */ chatId) => /** @type {any[]} */ (stateOf(chatId)?.approvals ?? []);
  /** What one waiting approval lets a notification do; without the chat's folder, only its words (what a push says). */
  const factsOf = (
    /** @type {string} */ chatId,
    /** @type {any} */ approval,
    /** @type {import('../../shared/lockScreenHold.mjs').Folder | undefined} */ folder = undefined,
  ) => lockFacts(approval, cardOf(approval, agentOf(chatId, approval)), folder);
  /** @type {Map<string, number>} when each card version was first told of: a notification answers it for a day */
  const toldAt = new Map();
  const told = (/** @type {string} */ version) => {
    if (!toldAt.has(version)) toldAt.set(version, now());
    if (toldAt.size > REMEMBERED) toldAt.delete(/** @type {string} */ (toldAt.keys().next().value));
  };
  const fresh = (/** @type {string} */ version) => {
    const at = toldAt.get(version);
    return at !== undefined && cardFresh({ at: Math.floor(at / 1000) }, now());
  };
  const approvalById = (/** @type {string} */ chatId, /** @type {string} */ cardId) =>
    approvalsOf(chatId).find((a) => String(a.id) === cardId);
  /** A question form of an ACP agent still waiting, by its card id: it has no approval. */
  const formWaits = (/** @type {string} */ chatId, /** @type {string} */ cardId) =>
    (stateOf(chatId)?.questions ?? []).some((/** @type {any} */ q) => q.status === 'pending' && acpFormCardId(q.id) === cardId);
  const device = (/** @type {string} */ pairId) => live.remote?.devices?.byPair(pairId) ?? null;

  return {
    enabled,
    /** The phone stored the card key it was handed. */
    stored: (/** @type {string} */ pairId, /** @type {string} */ kid) => live.remote?.pushCards?.ack(pairId, kid),
    /** Whether the Mac lets this phone answer from a notification: its switch under Settings > Connections, off until turned on. */
    mayAct: (/** @type {string} */ pairId) => device(pairId)?.lockAllow === true,
    /** A card started waiting (the banner for it was raised): its day starts now, however late the push goes. */
    raised(/** @type {string} */ chatId, /** @type {string | undefined} */ cardId) {
      const approval = enabled() && cardId ? approvalById(chatId, cardId) : undefined;
      if (approval) told(versionOf(live.controller.state, chatId, approval));
    },
    /**
     * The blob of one "needs you" push, or null to send it as before: the flag is off, the phone holds no card key yet, or the
     * banner names no card.
     * @param {{ pairId: string, ref: string, chatId: string, cardId?: string, chatTitle?: string, titles?: boolean }} o `titles`: chat titles in pushes are on
     * @returns {string | null}
     */
    seal({ pairId, ref, chatId, cardId, chatTitle = '', titles = false }) {
      if (!enabled() || !cardId) return null;
      const phone = device(pairId);
      const key = phone && live.remote?.pushCards?.keyFor(pairId);
      if (!key) return null;
      const approval = approvalById(chatId, cardId);
      // a card answered while its push waited for the person to leave the Mac: no blob can name what is left
      if (!approval && !formWaits(chatId, cardId)) return null;
      const facts = approval ? factsOf(chatId, approval) : { tool: 'question', line: '' };
      // the card's version, not its id: a harness reuses ids, and an answer must name this card alone
      const requestId = approval ? versionOf(live.controller.state, chatId, approval) : cardId;
      if (approval) told(requestId);
      return cards.seal({
        key,
        ref,
        requestId,
        rev: 0,
        detail: phone.pushDetails === true ? 'full' : 'minimal',
        titled: titles,
        at: now(),
        pad: CARD_PUSH_PAD_BYTES,
        card: {
          machine: machineName(),
          title: chatTitle,
          agent: agentOf(chatId, approval ?? null),
          tool: facts.tool,
          line: facts.line,
          question: facts.tool === 'question',
        },
      });
    },
    /**
     * The card a notification named, looked up among the chats waiting now: the approval with that version, `{ app: true }`
     * for a question (only the app has its form) or a card first told of more than a day ago, or null when it is no longer waiting.
     * @param {string} pairId @param {string} ref @param {string} requestId
     */
    async find(pairId, ref, requestId) {
      for (const chatId of live.controller.state.all()) {
        if (chatRef(pairId, chatId) !== ref || !reachable(chatId)) continue;
        const named = () => approvalsOf(chatId).find((a) => versionOf(live.controller.state, chatId, a) === requestId);
        if (!named()) return formWaits(chatId, requestId) ? { app: true } : null;
        if (!fresh(requestId)) return { app: true };
        const folder = folderRules(await cwdOf(chatId));
        // the card may have been answered while the folder was read
        const approval = named();
        if (!approval) return null;
        return { chatId, approvalId: approval.id, version: requestId, ...factsOf(chatId, approval, folder), app: false };
      }
      return null;
    },
  };
}

/**
 * What phones may do about this Mac's notifications: its settings (remote/pushSettingsOps.cjs) and Lock Screen triage, which
 * the push bridge also reaches as `live.lockScreen`.
 * @param {{ live: any, prefs: () => any, momoOn: () => boolean, agentOf: (chatId: string, approval: any) => string, reachable: (chatId: string) => boolean, cwdOf: (chatId: string) => Promise<string | null> }} o
 */
function phonePush({ live, prefs, momoOn, agentOf, reachable, cwdOf }) {
  live.lockScreen = createLockScreen({ live, agentOf, reachable, cwdOf });
  return { ...pushSettingsFor({ live, prefs, momoOn }), lockScreen: live.lockScreen };
}

module.exports = { createLockScreen, phonePush };
