// Wires Auto's subscription preference into Codex: the account pool's plan for Auto chats, which thread openings run on it, and the call a changed preference makes.
const { autoModeOf, prefersSubscription } = require('../../shared/autoRoute.mjs');
const { planThread } = require('../identity/contract/codexProvider.cjs');

/**
 * @param {object} o
 * @param {{ autoPlan: any, applied?: string | null, active: () => any, planMain: () => { id: string } | null, replan: () => void, forgetPlanPin?: (threadId: unknown) => void }} o.accounts the Codex account pool (identity/codexAccounts.cjs)
 * @param {{ current: () => unknown, planThread: any }} o.providers the thread providers (identity/contract/codexProvider.cjs)
 * @param {() => any} o.readState the saved app state (its `prefs` decides)
 * @param {any} o.live main's late-bound services: chats, controller; gets codexReplan
 */
function wireCodexAutoPlan({ accounts, providers, readState, live }) {
  const prefs = () => readState()?.prefs ?? null;
  // the preference (Settings → General), and whether the active key reaches threads through its provider, which leaves the
  // main app-server free to hold a ChatGPT login (identity/accounts/autoPlan.cjs)
  accounts.autoPlan = { on: () => prefersSubscription(prefs()), threaded: () => !!providers.current() };
  // which thread openings run on it: only once the app-server really signed in with that login (never on a guess while it
  // still holds the key), a helper never, a new thread only when its window opened it in Auto, another by its chat's own
  providers.planThread = (/** @type {string} */ method, /** @type {any} */ params, /** @type {boolean} */ helper) => {
    const plan = accounts.planMain();
    const onPlan = planThread({
      planned: !!plan && accounts.applied === plan.id,
      method,
      params,
      helper,
      chatAuto: (threadId) => !!autoModeOf(live.chats?.records.get(live.controller?.chatOf(threadId))?.meta?.config),
    });
    // a resumed chat that opens on the key instead of a ChatGPT login no longer runs on its plan pin
    if (!onPlan && method === 'thread/resume' && accounts.active()?.kind === 'apiKey') accounts.forgetPlanPin?.(params?.threadId);
    return onPlan;
  };
  // a changed preference signs the app-server in again (electron/app/ipc/chats.cjs onPrefs)
  live.codexReplan = () => accounts.replan();
}

module.exports = { wireCodexAutoPlan };
