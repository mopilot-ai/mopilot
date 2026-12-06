// How a Claude turn is paid for, as the adapter asks it of the harness: whether a key runs every login, whether a round costs money, and whether an Auto chat should look for a subscription login.
const { claudeBilling } = require('../../identity/contract/claudeBilling.cjs');

/**
 * The adapter's billing questions (part of the harness's turn API).
 * @param {ReturnType<typeof import('./auth.cjs').createAuth>} auth
 * @param {{ accts: { view: () => any } | null }} state
 */
function turnBilling(auth, state) {
  return {
    /** A key or MoPilot credits run the whole harness: there is no other login to move a chat to. */
    keyMode: () => auth.authMode() !== 'subscription',
    /** Whether a round costs money (an API key, the user's own provider), so a goal's round limit applies (claudeGoalRoundLimit). */
    metered: () => {
      const v = state.accts?.view();
      const a = v?.accounts?.find((/** @type {any} */ x) => x.id === v.active);
      const b = claudeBilling(auth.authMode(), auth.readBase(), a?.authMethod, auth.cloudRoute());
      return b.label === 'API key' || b.mode === 'routed';
    },
    /**
     * Whether the key setting pays per use whatever the login (a key, MoPilot credits or the shell's cloud account), so an
     * Auto chat looks for a subscription login (identity/contract/switch.cjs autoPlanLogin). The user's own provider (routed)
     * also chooses the models, so an Auto chat never leaves it.
     */
    autoPlanPaid: () => auth.cloudRoute() || auth.authMode() === 'apiKey' || auth.authMode() === 'mopilot',
  };
}

module.exports = { turnBilling };
