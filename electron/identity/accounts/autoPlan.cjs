// Auto chats on Codex prefer a ChatGPT login to the added API key (or MoPilot credits) the pool is set to: which login the main app-server signs in with for them, and when that choice is made again.
const { noteIgnored } = require('../../ignored.cjs');
const { AccountTokens, loginChanged } = require('./tokens.cjs');
const { DEFAULT_ID } = require('./providers.cjs');

/** @typedef {InstanceType<typeof import('../codexAccounts.cjs').Accounts>} Accounts */

/** A login's usage reading, for ranking: one not read yet counts as unused. */
const usedOf = (/** @type {{ limits?: { used?: number | null } | null }} */ a) => a.limits?.used ?? 0;

// An added key reaches Codex through its thread's own model provider (identity/contract/codexProvider.cjs), never the
// main app-server's sign-in, so the main app-server is free to hold a ChatGPT login. An Auto chat's thread then opens
// without the key's provider (harness/codexAutoPlan.cjs) and runs on that login through the relay; every other chat,
// and every helper thread, keeps the key. The CLI's own key, a key with no provider route (no auth helper) and a pool
// with no relay leave the main app-server on the key, so nothing changes there.
class AccountAutoPlan extends AccountTokens {
  constructor() {
    super();
    /**
     * Set by main (electron/app/identity.cjs): whether Auto prefers a subscription (Settings → General), and whether the
     * active key reaches threads through its own provider; null keeps the main app-server on the active account.
     * @type {{ on: () => boolean, threaded: () => boolean } | null}
     */
    this.autoPlan = null;
    /** @type {string | null} the login a sign-in replan() started is for, until it settles */
    this.replanning = null;
  }
  /**
   * The ChatGPT login the main app-server holds for Auto chats while the active account is an added key, or null: the
   * preference is on (Settings → General), the key reaches threads through its provider, the relay runs, and a ChatGPT
   * login is signed in and not out of usage (the least used first).
   * @this {Accounts}
   * @returns {import('../codexAccounts.cjs').Account | null}
   */
  planMain() {
    const hook = this.autoPlan;
    const act = this.active();
    if (!hook?.on() || !hook.threaded() || !this.relay || !act || act.kind !== 'apiKey' || act.id === DEFAULT_ID) return null;
    // a login the user paused from automatic switching never takes new chats for Auto, though the ones on it keep running
    const plans = this.subscriptions().filter((a) => this.healthy(a) && !this.isPaused(a));
    return plans.sort((x, y) => usedOf(x) - usedOf(y))[0] ?? null;
  }
  /**
   * The account the main app-server signs in with: the plan above, else the active one.
   * @this {Accounts}
   */
  mainAccount() {
    return this.planMain() ?? this.active();
  }
  /**
   * The plan changed (a login ran out or came back, the preference or the key setting changed): sign the main app-server
   * in again. Only once it has signed in at all: a (re)connect applies the account itself.
   * @this {Accounts}
   */
  replan() {
    const want = this.mainAccount()?.id ?? null;
    if (this.applied == null || want === this.applied || want === this.replanning) return;
    this.replanning = want;
    let signedIn = false;
    this.apply()
      .then(() => (signedIn = true))
      .catch((error) => noteIgnored('sign the Codex app-server in for Auto chats', error))
      .finally(() => {
        this.replanning = null;
        // the plan changed while this sign-in ran (a login came back, or ran out): apply the current choice too
        if (signedIn && (this.mainAccount()?.id ?? null) !== this.applied) this.replan();
      });
    this.changedSoon();
  }
  /**
   * The thread opens on a key, not a ChatGPT login: its plan pin no longer says what pays for it (limits.cjs turnAccount).
   * A chat the user placed on an account keeps its choice.
   * @this {Accounts}
   * @param {unknown} threadId
   */
  forgetPlanPin(threadId) {
    const pin = typeof threadId === 'string' ? this.pins.get(threadId) : null;
    if (!pin || pin.sticky || this.state.chatPins?.[/** @type {string} */ (threadId)]) return;
    this.pins.delete(/** @type {string} */ (threadId));
    this.changedSoon();
  }
  /**
   * A login ran out: Auto chats move to another plan, or back to the key.
   * @this {Accounts}
   * @param {Parameters<InstanceType<typeof AccountTokens>['markLimited']>} args
   */
  markLimited(...args) {
    super.markLimited(...args);
    this.replan();
  }
  /**
   * New usage readings: a login that came back can hold Auto chats again.
   * @this {Accounts}
   * @param {Parameters<InstanceType<typeof AccountTokens>['refreshUsage']>} args
   */
  async refreshUsage(...args) {
    const r = await super.refreshUsage(...args);
    this.replan();
    return r;
  }
}

// routing.cjs, above it in the manager's class chain, passes the login-changed error on
module.exports = { AccountAutoPlan, loginChanged };
