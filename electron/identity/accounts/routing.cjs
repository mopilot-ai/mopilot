// Relay routing on the Codex pool: which account serves each chat's model requests (accounts/relay.cjs asks), and where a chat put on an API key sends them.
const { noteIgnored } = require('../../ignored.cjs');
const { readAuth } = require('./records.cjs');
const { AccountAutoPlan, loginChanged } = require('./autoPlan.cjs');

/** @typedef {InstanceType<typeof import('../codexAccounts.cjs').Accounts>} Accounts */

// These methods keep no state of their own: accounts, pins and the pool's settings belong to Accounts.
class AccountRouting extends AccountAutoPlan {
  /** The names and pauses the user gave logins; set once main has them (app/identity.cjs). @type {InstanceType<typeof import('../accountMeta.cjs').AccountMeta> | null} */
  meta = null;
  /** The usage history kept for each login; set once main has it (app/identity.cjs). @type {InstanceType<typeof import('../usageHistory.cjs').UsageHistory> | null} */
  history = null;
  /** The user paused this account from automatic switching: it keeps its chats and takes no others. @this {Accounts} */
  isPaused(a) {
    return !!this.meta?.paused('codex', a.id);
  }
  /** What a sentence calls this account: the name the user gave it, else its email. @this {Accounts} */
  labelOf(a) {
    return (a && (this.meta?.get('codex', a.id)?.name ?? a.email)) || null;
  }
  /** A ChatGPT login that is signed in and not out of usage. @this {Accounts} */
  healthy(a) {
    return !!a && a.status === 'ok' && (a.kind || 'chatgpt') === 'chatgpt' && !this.limited(a);
  }
  /**
   * Whether a new chat's requests would be signed while the main app-server holds no login of its own: the active account
   * is signed in (a key reaches threads through its provider), or the relay pools two or more ChatGPT logins and pickFor
   * would place the chat on a healthy one (auto-switch on, or a spread pool). Otherwise every request goes out unsigned.
   * @this {Accounts}
   */
  servesNewChat() {
    if (this.active()?.status === 'ok') return true;
    const subs = this.subscriptions();
    return (
      !!this.relay &&
      subs.length >= 2 &&
      (this.state.autoSwitch || this.state.pool === 'spread') &&
      subs.some((a) => this.healthy(a) && !this.isPaused(a))
    );
  }
  /** Account load for spreading new chats: usage plus a nudge per chat already placed there. @this {Accounts} */
  load(a) {
    let n = 0;
    for (const p of this.pins.values()) if (p.id === a.id && Date.now() - p.at < 30 * 60_000) n++;
    return (a.limits?.used ?? 0) + n * 15;
  }
  /**
   * The account to serve a model request for `session` (a thread id). Returns null to pass the
   * request through unchanged (single account), or undefined when nothing is left to try.
   * @this {Accounts}
   */
  pickFor(session, tried) {
    const pin = session ? this.pins.get(session) : null;
    const pinned = pin && this.get(pin.id);
    if (pinned && (pinned.kind || 'chatgpt') !== 'chatgpt') return undefined; // a key whose route is gone: no other lane
    if (this.subscriptions().length < 2) return tried.size ? undefined : null;
    if (tried.size && !this.state.autoSwitch) return undefined;
    // a temporary chat keeps the account it started on, even out of usage: its history can't move
    if (pinned && this.ephemeral.has(session)) return tried.has(pinned.id) ? undefined : pinned;
    // a paused account keeps the chats on it (ok) and takes no others (the pool)
    const ok = (a) => this.healthy(a) && !tried.has(a.id);
    const act = this.mainAccount();
    // "Stop" keeps a chat on its account and the app on the active one, out or not; only a new chat in a spread pool is placed
    const stay = ok(pinned) || !this.state.autoSwitch ? pinned || (this.state.pool !== 'spread' || !session ? act : null) : null;
    if (stay) {
      if (stay === pinned) pin.at = Date.now();
      else if (session) this.pins.set(session, { id: stay.id, at: Date.now() });
      this.usageRefresh.used(stay.id);
      return stay;
    }
    const pool = this.state.accounts.filter((a) => ok(a) && !this.isPaused(a));
    let a;
    if (this.state.pool === 'spread' && session && !pinned)
      a = pool.sort((x, y) => this.load(x) - this.load(y) || Number(y === act) - Number(x === act))[0];
    else a = ok(act) ? act : pool.sort((x, y) => (x.limits?.used ?? 0) - (y.limits?.used ?? 0))[0];
    // A ChatGPT route only: an added key reaches Codex through its thread's own provider, and handing it to the relay
    // would read (and expire) a login that isn't one (autoPlan.cjs keeps the app-server on a login for Auto chats).
    if (!a) return tried.size ? undefined : act && (act.kind || 'chatgpt') === 'chatgpt' ? act : null;
    this.usageRefresh.used(a.id);
    if (session) this.pins.set(session, { id: a.id, at: Date.now() });
    // a chat the user put on an account leaves it only when that account can't serve it
    if (session && pinned && pinned !== a && this.state.chatPins?.[session]) delete this.state.chatPins[session];
    if (pinned && pinned !== a)
      this.notice({
        kind: 'moved',
        threadId: session,
        from: this.labelOf(pinned),
        to: this.labelOf(a),
        reason: this.unavailableReason(pinned),
      });
    if (this.state.pool !== 'spread' && a !== act && !this.planMain()) {
      // One account at a time: the account taking over becomes the active one everywhere.
      const from = this.labelOf(act);
      // switchTo restores the previous active account on failure; the chat is still served by `a`
      this.switchTo(a.id).then(
        () => this.notice({ kind: 'switched', reason: 'limit', from, to: this.labelOf(a) }),
        (error) => noteIgnored('make the Codex account serving a chat the active one', error),
      );
    }
    this.changedSoon();
    return a;
  }
  /** Where a chat pinned to an API key sends its requests, with which key. @this {Accounts} */
  keyRoute(session) {
    const pin = session ? this.pins.get(session) : null;
    const a = pin && this.get(pin.id);
    if (!a || a.kind !== 'apiKey' || a.status !== 'ok') return null;
    const auth = readAuth(this.home(a));
    return auth?.apiKey ? { base: a.baseUrl || 'https://api.openai.com/v1', key: auth.apiKey } : null;
  }
}

// the manager (codexAccounts.cjs) takes its base class and the login-changed error from the top of its class chain
module.exports = { AccountRouting, loginChanged };
