// A chat whose turn ended on its harness's usage limit follows two independent preferences (Settings → General): switch
// to another harness that takes it over in place (always, for a chat in Global Auto), or resume when its quota resets. With the user's fallback order on
// (fallbackMoves.cjs), the other failures it names are taken up here too, and that order decides where the chat goes. Main
// owns it on every harness, so it works with no window open and two windows cannot both send the Continue.
const { addHook, addGuard } = require('./hookChain.cjs');
const { guardInput } = require('./contract/inputGuard.cjs');
const crypto = require('node:crypto');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { authoredOr } = require('./authoredInput.cjs');
const { configuredSwitchModel } = require('../../shared/switchModel.mjs');
const { modelLabel } = require('../../shared/modelLabels.mjs');
const { failureReason } = require('../../shared/failureReason.mjs');

/** What the chat sends to pick up the turn the limit cut off. */
const CONTINUE_TEXT = 'Continue';
/** The quota is read as back this long after the time the registry names. */
const RESET_GRACE_MS = 30_000;
/** How long after the limit's turn ends before main acts: the account pool may have moved the chat on meanwhile. */
const SETTLE_MS = 2500;
/** setTimeout's longest wait. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** What a send's receipt says when the harness took the message (shared/sendReceipt.mjs). */
const ACCEPTED = new Set(['started', 'dispatched']);
const SHOWN = Object.freeze({ by: 'mopilot', title: 'Continuing after the usage limit' });

/** @typedef {{ resetsAt?: number | null, noAccountFallback?: boolean }} LimitInfo */

/**
 * @typedef {{ chatId: string, turnId: string | null, kind: string, afterSwitch: boolean, timer: unknown, itemId: string | null,
 *   reason: string, resetsAt: number | null, noAccountFallback?: boolean, attempted?: boolean }} Owner
 */

class LimitContinuation {
  /**
   * @param {object} o
   * @param {any} o.controller the ChatController whose hooks feed this
   * @param {AbortSignal} [o.signal] ends it (a test's); the app's lasts as long as the controller
   * @param {() => boolean} o.resumeEnabled resume on this harness after its quota resets
   * @param {(chatId: string) => boolean} o.switchEnabled switch this chat to another harness at a usage limit (the
   *   preference, or a chat in Global Auto)
   * @param {(kind: string) => boolean} o.exhausted all usable accounts of the source harness have run out
   * @param {() => any} [o.prefs] the destination harness's configured model, captured with its pending switch
   * @param {(chatId: string, own: string) => Promise<string | { harness: string, billing?: string } | null>} o.choose the harness
   *   that can run instead of `own`, with how its login is billed as its divider says it ("subscription")
   * @param {(kind: string) => number | null} o.resetAt when `kind`'s usage is back (ms), null when unknown or not out
   * @param {(chatId: string, item: object) => Promise<{ action?: string } | undefined>} o.send
   * @param {((chatId: string, text: string, show: { by: string, title: string }) => object) | null} [o.make] an authored input (authoredInput.cjs)
   * @param {InstanceType<typeof import('./fallbackMoves.cjs').FallbackMoves> | null} [o.chain] the user's fallback order
   */
  constructor({
    controller,
    signal = new AbortController().signal,
    resumeEnabled,
    switchEnabled,
    exhausted,
    choose,
    resetAt,
    send,
    make = null,
    prefs = () => ({}),
    chain = null,
  }) {
    this.controller = controller;
    this.signal = signal;
    this.resumeEnabled = resumeEnabled;
    this.switchEnabled = switchEnabled;
    this.exhausted = exhausted;
    this.prefs = prefs;
    this.choose = choose;
    this.resetAt = resetAt;
    this.send = send;
    this.make = make;
    this.chain = chain;
    /** @type {Map<string, { kind: string, noAccountFallback: boolean }>} chat → the turn's limit, until that turn ends */
    this.hits = new Map();
    /** @type {Map<string, { reason: string, resetsAt: number | null }>} what else the running turn failed of */
    this.failures = new Map();
    /** @type {Map<string, Owner>} */
    this.owners = new Map();
    /** chats whose Continue the app sent after a switch: a limit in that turn means both harnesses are out */
    this.switched = new Set();
    /** @type {Set<string>} ids of the Continue items this sends, which are not a newer input */
    this.own = new Set();
    addHook(controller, 'onLimit', (/** @type {string} */ chatId, /** @type {LimitInfo} */ limit) => this.hit(chatId, limit));
    addHook(controller, 'onFailure', (/** @type {string} */ chatId, /** @type {object} */ failure) => this.failed(chatId, failure));
    addHook(
      controller,
      'onFinished',
      (/** @type {{ chatId: string, turnId?: string | null, completed?: boolean, reported?: boolean }} */ e) => this.finished(e),
    );
    if (chain) {
      addHook(controller, 'onStartFailed', (/** @type {{ chatId: string, item: any, error?: string }} */ e) => {
        if (!this.own.has(e.item?.id)) void chain.startFailed(e).catch((x) => noteIgnored('move a message that did not start', x));
      });
      // a hook of its own, run without a wait: with the order off a start is exactly as before
      addHook(controller, 'onStarting', (/** @type {{ chatId: string, item: any }} */ start) => {
        try {
          chain.beforeStart(start);
        } catch (error) {
          noteIgnored('ready the fallback order for a message', error);
        }
      });
    }
    addGuard(controller, 'beforeDispatch', (/** @type {{ chatId: string, item: { id?: string } }} */ e) => {
      if (!e.item?.id || !this.own.has(e.item.id)) this.retire(e.chatId);
    });
    for (const name of ['onCrash', 'onInterrupt', 'onStopped'])
      addHook(controller, name, (/** @type {string} */ chatId) => this.retire(chatId));
    signal.addEventListener('abort', () => [...this.owners.keys()].forEach((id) => this.retire(id)), { once: true });
  }

  /** Either independent preference, or the fallback order, can take up a failed turn. */
  enabled(chatId = '') {
    return this.resumeEnabled() || this.switchEnabled(chatId) || this.chained(chatId);
  }

  /** Whether the user's fallback order moves this chat. */
  chained(chatId) {
    return !!chatId && !!this.chain?.active(chatId);
  }

  /** The adapter can rule out account failover for this turn even when the harness-wide pool reports capacity. */
  sourceUnavailable(owner) {
    return owner.noAccountFallback || this.exhausted(owner.kind);
  }

  canSwitch(owner) {
    return this.switchEnabled(owner.chatId) && this.sourceUnavailable(owner);
  }

  /**
   * The chat's running turn is ending on its harness's usage limit.
   * @param {string} chatId @param {LimitInfo} [limit]
   */
  hit(chatId, limit) {
    if (this.signal.aborted) return;
    if (limit?.resetsAt && this.chained(chatId)) this.failures.set(chatId, { reason: 'usage-limit', resetsAt: limit.resetsAt });
    try {
      const kind = this.controller.ref(chatId).kind;
      this.hits.set(chatId, { kind, noAccountFallback: limit?.noAccountFallback === true });
    } catch (error) {
      noteIgnored('read the harness of a chat at its usage limit', error);
    }
  }

  /** The chat's running turn failed with the harness's own signal or words. */
  failed(chatId, failure) {
    if (this.signal.aborted || !this.chained(chatId)) return;
    const reason = failureReason(failure);
    if (reason !== 'other') this.failures.set(chatId, { reason, resetsAt: this.failures.get(chatId)?.resetsAt ?? null });
  }

  /** Drops what the chat waits to do: its user's message, a Stop, a crash or a newer limit replaced it. */
  retire(chatId) {
    this.hits.delete(chatId);
    this.failures.delete(chatId);
    this.switched.delete(chatId);
    const owner = this.owners.get(chatId);
    if (!owner) return;
    this.owners.delete(chatId);
    clock.clearTimeout(/** @type {any} */ (owner.timer));
  }

  /** A turn ended: one that ended on the limit is taken up, once. */
  /** @param {{ chatId: string, turnId?: string | null, completed?: boolean, reported?: boolean }} e */
  finished({ chatId, turnId = null, completed = false, reported = false }) {
    const failure = this.failures.get(chatId);
    this.failures.delete(chatId);
    const hit = this.hits.get(chatId);
    // An explicit successful result cancels a limit recovery. An idle notification alone only says execution stopped.
    const kind =
      completed && reported ? undefined : (hit?.kind ?? (failure && this.chained(chatId) ? this.controller.ref(chatId).kind : undefined));
    this.hits.delete(chatId);
    const afterSwitch = this.switched.delete(chatId);
    if (!kind && completed && !this.signal.aborted)
      void this.chain?.succeeded(chatId).catch((e) => noteIgnored('keep a chat on its fallback order', e));
    if (!kind || this.signal.aborted || !this.enabled(chatId)) return;
    // every harness reports a limit more than once
    if (this.owners.get(chatId)?.turnId === turnId) return;
    this.retire(chatId);
    const { reason = 'usage-limit', resetsAt = null } = failure ?? {};
    /** @type {Owner} */
    const owner = {
      chatId,
      turnId,
      kind,
      afterSwitch,
      timer: null,
      itemId: null,
      reason,
      resetsAt,
      noAccountFallback: hit?.noAccountFallback,
    };
    this.owners.set(chatId, owner);
    owner.timer = clock.setTimeout(
      () => void this.settle(owner).catch((e) => noteIgnored('continue a chat at its usage limit', e)),
      SETTLE_MS,
    );
  }

  /** The chat is still where the limit left it: nothing runs, queues or waits to run. */
  stopped(owner) {
    if (this.signal.aborted || !this.enabled(owner.chatId) || this.owners.get(owner.chatId) !== owner) return false;
    const c = this.controller;
    const s = c.state.get(owner.chatId);
    // a step of the order that did not start leaves the chat showing that failure: the next step may still go
    const rest = s.turn === 'idle' || (owner.attempted && s.turn === 'crashed');
    return rest && !s.activeTurn && !s.queue.length && !s.pendingSwitch && c.ref(owner.chatId).kind === owner.kind;
  }

  async settle(owner) {
    if (!this.stopped(owner)) return;
    if (this.chained(owner.chatId)) return this.follow(owner);
    // one automatic switch per limit: a limit in the Continue it sent means the other harness is out too
    const to = !owner.afterSwitch && this.canSwitch(owner) ? await this.choose(owner.chatId, owner.kind) : null;
    if (!this.stopped(owner)) return;
    const pick = typeof to === 'string' ? { harness: to } : to;
    if (pick?.harness && this.canSwitch(owner)) return void (await this.switchTo(owner, pick.harness, pick.billing));
    this.wait(owner);
  }

  /** The failed turn goes along the user's order; with no step left, a used-up quota is waited for. */
  async follow(owner) {
    const chain = /** @type {InstanceType<typeof import('./fallbackMoves.cjs').FallbackMoves>} */ (this.chain);
    // an account pool that moves a used-up chat to another login by itself goes first
    if (owner.reason === 'usage-limit' && !this.sourceUnavailable(owner) && chain.o.poolMoves(owner.kind)) return this.wait(owner);
    const outcome = await chain.move(owner.chatId, {
      reason: owner.reason,
      resetsAt: owner.resetsAt,
      owned: () => this.stopped(owner),
      go: (step, billing, cause) => this.go(owner, step, billing, cause),
    });
    if (outcome === 'none' && owner.reason === 'usage-limit') this.wait(owner);
  }

  /** Sends Continue on one step of the order: another harness, or another login of this one. */
  async go(owner, step, billing, cause) {
    owner.attempted = true;
    const chain = /** @type {InstanceType<typeof import('./fallbackMoves.cjs').FallbackMoves>} */ (this.chain);
    const title = `${cause} · continuing on ${chain.o.label(step)}`;
    if (step.harness !== owner.kind)
      return this.switchTo(owner, step.harness, billing, { mode: 'chain', title, cause, account: step.account });
    const before = chain.here(owner.chatId);
    if (step.account) chain.o.pin(owner.chatId, step.harness, step.account);
    const sent = await this.sendContinue(owner, 'chain', title, chain.loginNote(cause, step));
    if (!sent.started && step.account) chain.restore(owner.chatId, before);
    return sent;
  }

  /**
   * Readies the switch and sends Continue, which settles it; `billing` is said in its divider (switch.cjs).
   * @param {Owner} owner @param {string} harness @param {string} [billing]
   * @param {{ mode?: string, title?: string, cause?: string, account?: string | null }} [o]
   */
  async switchTo(owner, harness, billing, { mode = 'switch', title = SHOWN.title, cause, account = null } = {}) {
    const { chatId } = owner;
    const model = configuredSwitchModel(harness, null, this.prefs());
    this.controller.state.patch(chatId, {
      pendingSwitch: {
        harness,
        model,
        modelLabel: model ? modelLabel(model) : '',
        mode: 'auto',
        // a refusal by the chat's access skips this step (isAccessHeld, 'step'), never drops the move
        auto: 'step',
        ...(billing ? { billing } : {}),
        ...(cause ? { cause } : {}),
        ...(account ? { account } : {}),
      },
    });
    // the session store hands back copies, so this switch is known by what it says
    const chosen = JSON.stringify(this.controller.state.get(chatId).pendingSwitch);
    this.switched.add(chatId);
    const sent = await this.sendContinue(owner, mode, title);
    if (sent.started) return sent;
    this.switched.delete(chatId);
    // a switch that settled before its message failed moved the chat: it is where this turn's failure now sits
    if (mode === 'chain' && this.controller.ref(chatId).kind === harness) owner.kind = harness;
    // the switch the failed send left is not the user's choice
    if (JSON.stringify(this.controller.state.get(chatId).pendingSwitch) === chosen)
      this.controller.state.patch(chatId, { pendingSwitch: null });
    return sent;
  }

  /** Sends Continue when the registry says the quota is back; a time it does not know leaves the note's button. */
  wait(owner) {
    if (!this.resumeEnabled()) return;
    const at = this.resetAt(owner.kind);
    if (at === null) return;
    this.arm(owner, at + RESET_GRACE_MS);
  }

  arm(owner, at) {
    owner.timer = clock.setTimeout(
      () => {
        if (!this.resumeEnabled() || !this.stopped(owner)) return;
        if (clock.now() < at) return this.arm(owner, at);
        // main's own compaction of the chat is running: the person's Continue goes after it, not away
        if (this.controller.rts.get(owner.chatId)?.silent) return this.arm(owner, clock.now() + SETTLE_MS);
        // limited again for longer: wait for that
        const later = this.resetAt(owner.kind);
        if (later !== null && later + RESET_GRACE_MS > clock.now()) return this.arm(owner, later + RESET_GRACE_MS);
        void this.sendContinue(owner, 'reset').catch((e) => noteIgnored('continue a chat when its usage is back', e));
      },
      Math.min(Math.max(at - clock.now(), 0), MAX_TIMER_MS),
    );
  }

  /**
   * @param {Owner} owner @param {string} mode @param {string} [title]
   * @param {object | null} [note] the divider of a move no switch settles (another login of the same harness)
   * @returns {Promise<{ started: boolean, error?: string }>} whether the harness took the message
   */
  async sendContinue(owner, mode, title = SHOWN.title, note = null) {
    const made = /** @type {{ id?: string }} */ (authoredOr(this.make, owner.chatId, CONTINUE_TEXT, { ...SHOWN, title }));
    const item = { ...made, id: made.id ?? crypto.randomUUID() };
    if (note) Object.assign(item, { opts: { .../** @type {any} */ (item).opts, note } });
    this.own.add(item.id);
    const still = () => {
      if (mode === 'chain') return this.chained(owner.chatId);
      return mode === 'switch' ? this.canSwitch(owner) : this.resumeEnabled();
    };
    guardInput(item, () => this.owners.get(owner.chatId) === owner && still());
    try {
      const receipt = /** @type {{ action?: string, error?: string } | undefined} */ (await this.send(owner.chatId, item));
      return { started: ACCEPTED.has(receipt?.action ?? ''), error: receipt?.error };
    } finally {
      this.own.delete(item.id);
    }
  }
}

module.exports = { LimitContinuation, CONTINUE_TEXT, RESET_GRACE_MS, SETTLE_MS };
