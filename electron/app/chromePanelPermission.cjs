// Codex's and Claude Code's permission menu for Chrome's side panel and a phone (chromePanelOptions.cjs): the app's four picks, shown by its composer's own rule, and a pick saved for the chat.
const { permissionMenu, PERMISSION_ORDER } = require('../../shared/permissionMenu.mjs');
const { effectivePermission, permissionPick, standingMode, turnHoldsPermission } = require('../../shared/effectivePermission.mjs');
const { saveMeta } = require('../../shared/metaSave.mjs');

/** @typedef {import('./chromePanelOptions.cjs').PanelModel} PanelModel */
/** @typedef {import('./chromePanelOptions.cjs').PanelPermission} PanelPermission */

/**
 * @param {object} d
 * @param {any} d.live main's late-bound services: chats, controller, patchPrefs
 * @param {() => any} d.prefs the app's prefs
 * @param {(chatId: string) => boolean} d.onMachine whether a chat runs on a machine
 */
function createPanelPermission({ live, prefs, onMachine }) {
  return {
    /**
     * `value` is the mode the chat stands in and `next`, when there is one, the pick that waits for its next message: a client that
     * knows no `next` goes on showing what runs, never a mode the harness has not taken.
     */
    menu(/** @type {'codex' | 'claude'} */ family, /** @type {PanelModel | undefined} */ model, /** @type {string | undefined} */ chatId) {
      const menu = permissionMenu(family);
      /** @type {PanelPermission[]} */
      const rows = menu.rows.map((r) => ({
        ...r,
        ...(r.id === 'full-access' && { full: true }),
        // as the app's menu: a model that can't auto-approve can't take "Approve for me"
        ...(r.id === 'auto-review' && model?.autoMode === false && { disabled: "This model can't auto-approve" }),
      }));
      const state = chatId ? live.controller.state.get(chatId) : null;
      const config = chatId ? live.chats.records.get(chatId)?.meta?.config : null;
      const mode = effectivePermission(
        config,
        prefs().permission,
        // in Plan while its switch is on, and out of it once that is off: the agent hears of either only with the next message
        state && { ...state, permission: state.plan === true ? 'plan' : standingMode(state) },
      );
      // a chat on a machine keeps its pick beside the machine (`hostPermission`), and its Host says what it runs in
      const next = chatId && onMachine(chatId) ? mode : effectivePermission(config, prefs().permission);
      const { shown, waits } = permissionPick({ keepsTurnSandbox: menu.keepsTurnSandbox, mode, next, held: turnHoldsPermission(state) });
      if (shown === 'plan')
        rows.unshift({
          id: 'plan',
          label: 'Plan mode',
          detail: 'Reads and plans only. Pick another to leave it.',
          disabled: 'Plan mode is active',
        });
      // a Plan a linked session saved for later is no row of this menu
      return { title: 'What MoPilot can do', value: shown, rows, ...(waits && next !== 'plan' && { next }) };
    },
    permit(/** @type {{ value: string, chatId?: string }} */ p) {
      if (!PERMISSION_ORDER.includes(/** @type {any} */ (p.value))) throw new Error("That permission isn't one MoPilot has.");
      if (p.chatId && live.chats.records.has(p.chatId)) {
        const config = live.chats.records.get(p.chatId)?.meta?.config ?? {};
        if (!saveMeta(live.chats, p.chatId, { config: { ...config, permission: p.value } }))
          throw new Error('The chat’s permissions could not be saved.');
        // the pick is the way out of Plan here: the side panel and the phone have no switch for it, and their messages leave the mode to the chat
        if (live.controller.state.get(p.chatId)?.plan === true) live.controller.state.patch(p.chatId, { plan: false });
      }
      live.patchPrefs({ permission: p.value });
    },
  };
}

module.exports = { createPanelPermission };
