// A chat's moves along the user's fallback order (Settings → General, shared/fallbackChain.mjs): which agent or login takes over when one can't answer, moving ahead of a nearly used quota, and going back to the first choice once it recovers. The chat's saved record (meta `fallback`) is what every window shows, and no move is made without one. What a turn owns and sends stays limitContinue.cjs's; a machine's chats are not this one's (the Host composes its own).
const { loginKey, nextSteps, NEARLY_EXHAUSTED } = require('../../shared/fallbackChain.mjs');
const { failureReason, failurePhrase } = require('../../shared/failureReason.mjs');
const { isAccessHeld } = require('../../shared/switchAccess.mjs');
const { configuredSwitchModel } = require('../../shared/switchModel.mjs');
const { modelLabel } = require('../../shared/modelLabels.mjs');
const { isJsonRecord } = require('../../shared/jsonRecord.mjs');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');

/** A chat moved ahead of a limit goes back once its first choice has at least this fraction left. */
const RECOVERED = NEARLY_EXHAUSTED * 2;

/** @typedef {import('../../shared/fallbackChain.mjs').FallbackStep} FallbackStep */
/** @typedef {import('../../shared/fallbackChain.mjs').FallbackPlace} Place */
/**
 * The chat's saved record. `pending`: the move waits for the next message; `returning`: that message goes back home;
 * `declined`: the user kept the first choice when a move ahead of its limit was offered.
 * @typedef {import('../../shared/fallbackChain.mjs').FallbackRecord} Record_
 */

/** @param {unknown} p @returns {p is Place} */
const isPlace = (p) => isJsonRecord(p) && typeof p.harness === 'string' && typeof p.label === 'string';

class FallbackMoves {
  /**
   * @param {object} o
   * @param {any} o.controller the ChatController
   * @param {{ record: (id: string) => any, patchMeta: (id: string, patch: object) => boolean }} o.chats
   * @param {InstanceType<typeof import('./harnessRests.cjs').HarnessRests>} o.rests
   * @param {() => FallbackStep[]} o.steps the user's order; none while it is off
   * @param {(key: string) => boolean} [o.paused] whether the user paused the login (its loginKey) from automatic switching
   * @param {(chatId: string) => boolean} o.eligible false for a chat another owner moves (MoMo's, a machine's)
   * @param {(chatId: string) => string | null} o.loginOf the account the chat runs on now, null for a harness with one login
   * @param {(chatId: string) => string | null} o.pinnedOf the account the chat itself is pinned to, null when it follows its harness
   * @param {(harness: string) => boolean} o.poolMoves whether the harness's account pool moves a used-up chat by itself
   * @param {(harness: string) => string | null} o.activeAccount the account a step that names none would run on
   * @param {(chatId: string, harness: string, account: string | null) => void} o.pin put the chat on another login of its
   *   harness; null: no login of its own again
   * @param {(chatId: string, step: FallbackStep) => Promise<{ billing?: string } | null>} o.fit null when the step can't take
   *   the chat now, or "Automatic switching may use" keeps it out
   * @param {(harness: string) => number | null} o.capacity the fraction of its usage left, null when not known
   * @param {(harness: string) => number | null} o.resetAt when its used-up quota comes back (ms)
   * @param {(chatId: string) => Promise<boolean>} [o.folderGone] whether the folder the chat works in is gone
   * @param {(step: FallbackStep) => string} o.label
   * @param {() => any} [o.prefs]
   * @param {(chatId: string) => void} o.changed tell every window the chat's record changed
   */
  constructor(o) {
    this.o = o;
    /** @type {Set<string>} chats a move is sending in: their own start is not redirected */
    this.moving = new Set();
    /** @type {Set<string>} chats this run readied a move ahead in: a missing one is the user's cancel, not a restart's */
    this.offered = new Set();
    /** @type {Set<string>} chats whose return failed for a reason that rests nothing: not tried again by itself */
    this.held = new Set();
  }

  /** @param {string} chatId */
  active(chatId) {
    return this.o.steps().length > 0 && this.o.eligible(chatId);
  }

  /** @param {string} chatId @returns {FallbackStep} */
  current(chatId) {
    return { harness: this.o.controller.ref(chatId).kind, account: this.o.loginOf(chatId) };
  }

  /** @param {FallbackStep} step @returns {FallbackStep} */
  resolve(step) {
    return { harness: step.harness, account: step.account ?? this.o.activeAccount(step.harness) };
  }

  /** @param {FallbackStep} step @returns {Place} */
  place(step) {
    return { harness: step.harness, account: step.account, label: this.o.label(step) };
  }

  /** The chat's current login as the record keeps it, with the model a return puts back. @param {string} chatId @returns {Place} */
  here(chatId) {
    const model = this.o.chats.record(chatId)?.meta?.config?.model ?? null;
    return { ...this.place(this.current(chatId)), model, pinned: !!this.o.pinnedOf(chatId) };
  }

  /** Puts the chat's login back as `place` had it, on the harness it is on: its own pin, or none. @param {string} chatId @param {Place} place */
  restore(chatId, place) {
    if (place.account && this.current(chatId).harness === place.harness)
      this.o.pin(chatId, place.harness, place.pinned ? place.account : null);
  }

  /** @param {string} chatId @returns {Record_ | null} */
  record(chatId) {
    const r = this.o.chats.record(chatId)?.meta?.fallback;
    return isJsonRecord(r) && isPlace(r.home) && isPlace(r.on) && Array.isArray(r.tried) ? /** @type {any} */ (r) : null;
  }

  /** @param {string} chatId @param {Record_ | null} record */
  write(chatId, record) {
    if (!record) this.held.delete(chatId);
    if (!record && !this.o.chats.record(chatId)?.meta?.fallback) return;
    if (this.o.chats.patchMeta(chatId, { fallback: record })) this.o.changed(chatId);
  }

  /** @param {string} key */
  resting(key) {
    return !!this.o.rests.active(key);
  }

  /** The steps worth trying once `current` failed. @param {FallbackStep} current @param {string[]} tried */
  candidates(current, tried) {
    return nextSteps({
      steps: this.o.steps().map((s) => this.resolve(s)),
      current: loginKey(current),
      tried,
      resting: (k) => this.resting(k) || !!this.o.paused?.(k),
    });
  }

  /**
   * The chat's login could not answer: it rests, and the chat goes on at the next step that takes it.
   * @param {string} chatId
   * @param {object} o
   * @param {string} o.reason
   * @param {number | null} [o.resetsAt]
   * @param {() => boolean} o.owned whether the failure is still the chat's last word
   * @param {(step: FallbackStep, billing: string | undefined, cause: string) => Promise<{ started: boolean, error?: string }>} o.go
   *   `cause`: why the chat moves, as its divider says it
   * @returns {Promise<'moved' | 'none' | 'retired'>}
   */
  async move(chatId, { reason, resetsAt = null, owned, go }) {
    const current = this.current(chatId);
    this.o.rests.record(loginKey(current), reason, { resetsAt: resetsAt ?? this.o.resetAt(current.harness) });
    const before = this.record(chatId);
    const home = before?.home ?? this.here(chatId);
    const tried = [...new Set([...(before?.tried ?? []), loginKey(current)])];
    for (const step of this.candidates(current, tried)) {
      const fit = await this.o.fit(chatId, step);
      if (!owned()) return 'retired';
      if (!fit) continue;
      // said of the login that just failed, which after a first move is not the first choice
      const cause = this.why(current, reason);
      let result;
      try {
        result = await this.sending(chatId, () => go(step, fit.billing, cause));
      } catch (error) {
        // a login that cannot be pinned, say: the step failed
        noteIgnored('take a step of the fallback order', error);
        result = { started: false, error: messageOf(error) };
      }
      tried.push(loginKey(step));
      if (result.started) {
        this.write(chatId, { home, on: this.place(step), reason: before?.reason ?? reason, tried, at: clock.now() });
        return 'moved';
      }
      if (!owned()) return 'retired';
      await this.rest(chatId, step, result.error);
    }
    // no step took it, yet a switch may have settled before its start failed: the record says where the chat is
    const here = this.current(chatId);
    if (loginKey(here) !== loginKey(home))
      this.write(chatId, { home, on: this.place(here), reason: before?.reason ?? reason, tried, at: clock.now() });
    return 'none';
  }

  /** Runs `work` that sends for a move: its own start is neither redirected nor taken up again. @template T @param {string} chatId @param {() => Promise<T>} work */
  async sending(chatId, work) {
    if (this.moving.has(chatId)) return work();
    this.moving.add(chatId);
    try {
      return await work();
    } finally {
      this.moving.delete(chatId);
    }
  }

  /** "Codex is overloaded". @param {FallbackStep} failed @param {string} reason */
  why(failed, reason) {
    return failurePhrase(this.o.label(failed), reason);
  }

  /**
   * Why a message did not start, as far as it says anything about the agent: a start in a folder that is gone does not,
   * and neither does a switch an auto path held rather than widen (#6336 A1 review) — its own `say` names the reason.
   * @param {string} chatId @param {unknown} error
   */
  async startReason(chatId, error) {
    if (isAccessHeld(error)) return 'access-held';
    const why = failureReason({ message: error, phase: 'start' });
    return why === 'will-not-start' && (await this.o.folderGone?.(chatId)) ? 'other' : why;
  }

  /**
   * A step that was picked did not start: it rests when its error is the agent's own, never for a switch an auto path
   * held instead of widening the chat's access — the step itself is healthy, so the chain tries it again later.
   * @param {string} chatId @param {FallbackStep} step @param {unknown} error
   * @returns {Promise<string>} the reason
   */
  async rest(chatId, step, error) {
    const why = await this.startReason(chatId, error);
    if (why !== 'access-held') this.o.rests.record(loginKey(step), why);
    return why;
  }

  /**
   * A switch to `step`, waiting for the chat's next message.
   * @param {string} chatId @param {Place} step @param {string} kind @param {string} [cause] why, for its divider
   */
  ready(chatId, step, kind, cause) {
    if (kind === 'ahead') this.offered.add(chatId);
    const model = configuredSwitchModel(step.harness, step.model ?? null, this.o.prefs?.());
    this.o.controller.state.patch(chatId, {
      pendingSwitch: {
        harness: step.harness,
        model,
        modelLabel: model ? modelLabel(model) : '',
        mode: 'auto',
        // a refusal by the chat's access skips this step (isAccessHeld, 'step'), never drops the move
        auto: 'step',
        fallback: kind,
        ...(cause ? { cause } : {}),
        ...(step.account && step.pinned !== false ? { account: step.account } : {}),
      },
    });
  }

  /** Whether the first choice can take the chat back. @param {Record_} record */
  recovered(record) {
    if (record.reason === 'model-gone' || this.resting(loginKey(record.home))) return false;
    if (record.reason !== 'near-limit') return true;
    const left = this.o.capacity(record.home.harness);
    return left !== null && left >= RECOVERED;
  }

  /**
   * A message is about to start: one on a fallback goes back to the first choice once that recovered (the switch's divider
   * says so), and a move the user cancelled or a switch they made themselves ends the record.
   * @param {{ chatId: string, item?: any }} start
   */
  beforeStart({ chatId, item }) {
    if (this.moving.has(chatId) || !this.active(chatId)) return;
    const record = this.record(chatId);
    if (!record) return;
    const pending = this.o.controller.state.get(chatId).pendingSwitch;
    if (pending) return pending.fallback ? undefined : this.write(chatId, null);
    const here = loginKey(this.current(chatId));
    if (here === loginKey(record.home)) {
      if (record.pending && record.reason === 'near-limit') return this.unsent(chatId, record);
      if (!record.declined) this.write(chatId, null);
      return;
    }
    if (here !== loginKey(record.on)) return this.write(chatId, null);
    if (!this.held.has(chatId) && this.recovered(record)) this.goHome(chatId, record, item);
  }

  /**
   * A move ahead was waiting and its switch is gone: the user cancelled it, or a restart did not keep it. After a restart
   * the record is dropped: the next answer decides again, with the order, the rests and the billing as they are then.
   * @param {string} chatId @param {Record_} record
   */
  unsent(chatId, record) {
    this.write(chatId, this.offered.delete(chatId) ? { ...record, pending: false, declined: true } : null);
  }

  /**
   * The divider of a move to another login of the same harness, which no switch settles.
   * @param {string} cause @param {FallbackStep} step
   */
  loginNote(cause, step) {
    return { kind: 'switch', text: `${cause}. Continued on ${this.o.label(step)}` };
  }

  /** @param {string} chatId @param {Record_} record @param {any} [item] the message going back with it */
  goHome(chatId, record, item) {
    const { home } = record;
    if (home.harness !== this.o.controller.ref(chatId).kind) {
      this.ready(chatId, home, 'return');
      return this.write(chatId, { ...record, pending: true, returning: true, tried: [] });
    }
    try {
      this.restore(chatId, home);
      if (item) item.opts = { ...item.opts, note: this.loginNote(`${home.label} can answer again`, home) };
    } catch (error) {
      // the message goes on where the chat is
      return noteIgnored('go back to the first login', error);
    }
    this.write(chatId, null);
  }

  /** A turn got its answer. @param {string} chatId */
  async succeeded(chatId) {
    if (!this.active(chatId)) return;
    const record = this.record(chatId);
    const here = loginKey(this.current(chatId));
    if (record && here === loginKey(record.home)) {
      if (!record.declined || this.recovered(record)) this.write(chatId, null);
      return;
    }
    if (record) {
      if (here !== loginKey(record.on)) return this.write(chatId, null);
      return this.write(chatId, { ...record, pending: false, returning: false, tried: [] });
    }
    await this.ahead(chatId);
  }

  /** Whether the chat sits idle with nothing waiting to be sent. @param {string} chatId */
  idle(chatId) {
    const s = this.o.controller.state.get(chatId);
    return s.turn === 'idle' && !s.activeTurn && !s.queue.length && !s.pendingSwitch;
  }

  /** The chat's quota is nearly used: its next message is readied for the next harness that has more left. @param {string} chatId */
  async ahead(chatId) {
    const current = this.current(chatId);
    const left = this.o.capacity(current.harness);
    if (left === null || left >= NEARLY_EXHAUSTED || !this.idle(chatId)) return;
    for (const step of this.candidates(current, [])) {
      const there = this.o.capacity(step.harness);
      if (step.harness === current.harness || (there !== null && there < RECOVERED)) continue;
      const fit = await this.o.fit(chatId, step);
      if (!this.idle(chatId) || this.record(chatId) || this.current(chatId).harness !== current.harness) return;
      if (!fit) continue;
      const home = this.here(chatId);
      this.ready(chatId, this.place(step), 'ahead', this.why(current, 'near-limit'));
      return this.write(chatId, { home, on: this.place(step), reason: 'near-limit', tried: [], at: clock.now(), pending: true });
    }
  }

  /**
   * The user's message did not start (it waits in the queue). One whose agent can't take it goes to the next step; one a
   * return or a move ahead redirected goes back to where the chat is. A switch the user chose is left to them.
   * @param {{ chatId: string, item: any, error?: string, unstopped?: () => void }} failed `unstopped` throws once the user stopped the chat since the start began
   */
  async startFailed({ chatId, item, error, unstopped }) {
    if (this.moving.has(chatId) || !this.active(chatId) || !item?.opts?.human || item.peer || error === 'turn_changed') return;
    const state = this.o.controller.state;
    const pending = state.get(chatId).pendingSwitch;
    if (pending && !pending.fallback) return;
    // counted from when the start began: a Stop during it keeps the message unsent
    const stopped = unstopped ?? this.o.controller.stopCheck(chatId);
    // the message still waits, nothing else runs or is chosen, and the user has not stopped the chat since
    const owned = () => {
      const s = state.get(chatId);
      try {
        stopped();
      } catch {
        return false;
      }
      return !s.activeTurn && !s.pendingSwitch && s.queue.some((q) => q.id === item.id);
    };
    const resend = () => Promise.resolve(this.o.controller.sendNow(chatId, item.id, item.origin, true));
    try {
      stopped();
    } catch {
      return;
    }
    await this.sending(chatId, async () => {
      if (pending) {
        // our own switch did not settle: its target rests and the choice is dropped
        const target = { harness: pending.harness, account: pending.account ?? this.o.activeAccount(pending.harness) };
        state.patch(chatId, { pendingSwitch: null });
        // nothing rests it: a return is not tried again on every message
        if ((await this.rest(chatId, target, error)) === 'other' && pending.fallback === 'return') this.held.add(chatId);
        const record = this.record(chatId);
        if (record) this.write(chatId, pending.fallback === 'ahead' ? null : { ...record, pending: false, returning: false });
        if (owned()) await resend();
        return;
      }
      const reason = await this.startReason(chatId, error);
      if (reason === 'other') return;
      await this.move(chatId, {
        reason,
        owned,
        go: async (step, _billing, cause) => {
          const before = this.here(chatId);
          if (step.harness !== before.harness) this.ready(chatId, this.place(step), 'move', cause);
          else if (step.account) {
            this.o.pin(chatId, step.harness, step.account);
            // the message still waiting carries the move's divider
            const note = this.loginNote(cause, step);
            const queue = state.get(chatId).queue.map((q) => (q.id === item.id ? { ...q, opts: { ...q.opts, note } } : q));
            state.patch(chatId, { queue });
          }
          const sent = /** @type {{ status?: string, error?: string }} */ (await resend());
          if (sent.status === 'sent') return { started: true };
          if (state.get(chatId).pendingSwitch?.fallback) state.patch(chatId, { pendingSwitch: null });
          if (step.harness === before.harness) this.restore(chatId, before);
          return { started: false, error: sent.error };
        },
      });
    });
  }

  /** The banner's "Switch back": the first choice again, by the user's word. @param {string} chatId @returns {boolean} */
  switchBack(chatId) {
    const record = this.record(chatId);
    if (!record) return false;
    this.o.rests.clear(loginKey(record.home));
    const state = this.o.controller.state;
    if (state.get(chatId).pendingSwitch?.fallback) state.patch(chatId, { pendingSwitch: null });
    const current = this.current(chatId);
    if (loginKey(current) === loginKey(record.home)) {
      this.write(chatId, record.reason === 'near-limit' ? { ...record, pending: false, declined: true } : null);
      return true;
    }
    if (record.home.harness !== current.harness) {
      this.ready(chatId, record.home, 'return');
      // a switch the user asked for is theirs: it stays chosen if it fails
      const { fallback: _ours, ...chosen } = state.get(chatId).pendingSwitch;
      state.patch(chatId, { pendingSwitch: chosen });
    } else this.restore(chatId, record.home);
    this.write(chatId, null);
    return true;
  }
}

module.exports = { FallbackMoves, RECOVERED };
