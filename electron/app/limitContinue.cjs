// The limit continuation's composition: a chat whose turn ended on its harness's usage limit goes on by itself, with the
// registry's quotas and the chat controller behind it (session/limitContinue.cjs).
const { LimitContinuation } = require('../session/limitContinue.cjs');
const { chooseHarness, quotaResetOf, billingWords } = require('../session/orchestration/autoHarness.cjs');
const { switchesInPlace } = require('../session/switch.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { authoredInput } = require('../session/authoredInput.cjs');
const { fallbackFor } = require('./fallbackMoves.cjs');
const { isMomoMeta } = require('../../shared/momoChat.mjs');
const { autoSwitchBilling, resumeAfterQuotaReset, switchHarnessAtLimit } = require('../../shared/limitPolicy.mjs');
const { autoModeOf } = require('../../shared/autoRoute.mjs');
const { attachChatLimit } = require('../session/chatLimit.cjs');

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: the controller, chats and identity registry
 * @param {any} o.orchestrator what chooseHarness reads (the harnesses that can run now)
 * @param {() => import('../../shared/limitPolicy.mjs').LimitPreferences | null | undefined} o.prefs the independent reset and harness-switch prefs
 * @param {(channel: string, payload: unknown) => void} o.broadcastAll to every window
 * @param {{ ipcMain: any, appWindow: (event: any) => void, userData: string, projectOf?: (chatId: string) => Promise<string | null> }} [o.fallback] the user's fallback order (./fallbackMoves.cjs)
 */
function attachLimitContinue({ live, orchestrator, prefs, broadcastAll, fallback }) {
  const controller = live.controller;
  // the row says Limited with the time left, and the snooze menu offers until usage resets
  attachChatLimit({
    controller,
    chats: () => live.chats,
    resetAt: (chatId) =>
      quotaResetOf(live.identity?.instances(parseKind(controller.ref(chatId).kind)?.family), controller.ref(chatId).kind),
  });
  const order = fallback
    ? fallbackFor({ live, orchestrator, prefs, broadcastAll, userData: fallback.userData, projectOf: fallback.projectOf })
    : null;
  fallback?.ipcMain.handle('fallback:options', (/** @type {any} */ event) => (fallback.appWindow(event), order?.options()));
  fallback?.ipcMain.handle('fallback:switchBack', (/** @type {any} */ event, /** @type {unknown} */ chatId) => {
    fallback.appWindow(event);
    return order?.switchBack(String(chatId));
  });
  return new LimitContinuation({
    chain: order?.chain,
    controller,
    prefs,
    resumeEnabled: () => resumeAfterQuotaReset(prefs()),
    // a chat in Global Auto has already let MoPilot pick its harness: running out moves it on without the preference
    switchEnabled: (chatId) =>
      switchHarnessAtLimit(prefs()) || (!!chatId && autoModeOf(live.chats?.records?.get(chatId)?.meta?.config) === 'global'),
    // ACP has one harness-owned account: its limit event is the evidence. First-tier pools must all be exhausted.
    exhausted: (kind) => !!parseKind(kind)?.basic || orchestrator.o.quota?.(kind)?.limited === true,
    choose: async (chatId, own) => {
      // a MoMo chat stays on its brain's harness (only MoMo's brain moves it): it goes on when that quota is back
      if (isMomoMeta(live.chats?.records?.get(chatId)?.meta)) return null;
      try {
        // any admitted harness that takes a chat over in place (session/switch.cjs), as subscriptions first allow
        const others = orchestrator.o.kinds().filter((/** @type {string} */ k) => !switchesInPlace(k));
        const pick = await chooseHarness(orchestrator, chatId, {
          exclude: [own, ...others],
          billing: autoSwitchBilling(prefs()),
        });
        return { harness: pick.harness, billing: billingWords(pick.billing) };
      } catch (error) {
        if (error?.code !== 'no_harness') noteIgnored('pick a harness for a chat at its usage limit', error);
        return null;
      }
    },
    resetAt: (kind) => quotaResetOf(live.identity?.instances(parseKind(kind)?.family), kind),
    send: (chatId, item) => controller.send(chatId, item, null, true),
    // shown as MoPilot's in every window, never as the user's words
    make: (chatId, text, show) => {
      const item = authoredInput(live.chats, chatId, text, show);
      broadcastAll('chats:changed', { id: chatId, chat: live.chats.get(chatId) });
      return item;
    },
  });
}

module.exports = { attachLimitContinue };
