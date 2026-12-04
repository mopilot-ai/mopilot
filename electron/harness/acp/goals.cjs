// MoPilot-managed goal loop for ACP harnesses that do not advertise a native /goal command (such as opencode).
const crypto = require('node:crypto');
const { clock } = require('../../platform/ports/clock.cjs');
const { asGoalCommand } = require('../../session/contract/inputGuard.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { normalizeContentBlock } = require('../../../shared/contentBlocks.mjs');
const { acpStop, isLimitError, stopErrorText } = require('../../../shared/acpStop.mjs');
const { canExtendClaudeGoal, canResumeClaudeGoal, claudeGoalExtended, claudeGoalRestarted } = require('../../../shared/claudeGoals.mjs');
const {
  ACP_GOAL_ROUND_LIMIT,
  acpGoalAfterTurn,
  acpGoalContinuePrompt,
  acpGoalEdit,
  acpGoalFresh,
  acpGoalStartPrefix,
  parseAcpGoalVerdict,
} = require('../../../shared/acpGoals.mjs');

const busy = (s) => s?.turn === 'running' || s?.turn === 'awaitingUser';
const hasCommand = (commands, name) =>
  Array.isArray(commands) && commands.some((c) => String(typeof c === 'string' ? c : (c?.name ?? '')).replace(/^\//, '') === name);
const joinPrefix = (a, b) => (a && b ? `${a}\n\n${b}` : a || b);

class AcpGoals {
  /**
   * @param {object} o
   * @param {{ get(chatId: string): any }} o.state SessionStore
   * @param {(chatId: string, goal: any) => unknown} o.setGoal writeGoal
   * @param {(chatId: string) => { kind: string, key: string }} o.ref ChatController.ref
   * @param {(chatId: string, item: any) => Promise<any>} o.enqueue ChatController.send
   * @param {(chatId: string) => Promise<unknown>} o.cancel cancel active ACP prompt for chat
   * @param {() => number} [o.clock] epoch ms
   */
  constructor(o) {
    this.state = o.state;
    this.setGoal = o.setGoal;
    this.ref = o.ref;
    this.enqueue = o.enqueue;
    this.cancel = o.cancel;
    this.clock = o.clock ?? (() => clock.now());
    /** @type {Map<string, { id: string, key: string, turnId: string | null, text: string }>} */
    this.runs = new Map();
  }

  /** Whether this chat's current ACP session natively lists a /goal command. */
  hasNativeGoal(chatId) {
    return hasCommand(this.state?.get(chatId)?.acp?.commands, 'goal');
  }

  /** Current segment key for `chatId`, or null when unknown. */
  currentKey(chatId) {
    try {
      return this.ref?.(chatId)?.key ?? null;
    } catch {
      return null;
    }
  }

  /** Current goal snapshot in SessionState. */
  goal(chatId) {
    return this.state?.get(chatId)?.goal ?? null;
  }

  /** Whether a queued continuation turn still belongs to the active goal run on this segment. */
  isRunCurrent(chatId, token) {
    if (!token || typeof token !== 'object') return false;
    const run = this.runs.get(chatId);
    const goal = this.goal(chatId);
    return !!run && run.id === token.id && run.key === token.key && this.currentKey(chatId) === token.key && goal?.status === 'active';
  }

  /** Record the turnId of a started continuation turn so its streamed reply is collected for this run. */
  noteContinuationStarted(chatId, key, turnId, token) {
    const run = this.runs.get(chatId);
    if (!run || !token || run.id !== token.id || run.key !== key) return;
    run.turnId = turnId ?? null;
    run.text = '';
  }

  /**
   * Start a goal on an ACP chat: native /goal harnesses pass through verbatim; others run MoPilot's managed loop.
   * @param {(chatId: string, ref: any, item: any, origin: any) => Promise<any>} startTurn
   */
  async startGoal(chatId, ref, item, origin, startTurn) {
    if (this.hasNativeGoal(chatId)) return startTurn(chatId, ref, asGoalCommand(item), origin);
    const opts = item.opts ?? {};
    const objective = String(opts.goal ?? item.text ?? '').trim();
    const { goal: _g, ...restOpts } = opts;
    const runId = crypto.randomUUID();
    const run = { id: runId, key: ref.key, turnId: null, text: '' };
    this.runs.set(chatId, run);
    const initial = acpGoalFresh(chatId, objective, this.clock() / 1000, ACP_GOAL_ROUND_LIMIT);
    this.setGoal(chatId, initial);
    const nextItem = {
      ...item,
      text: String(item.text ?? '').trim() || objective,
      opts: { ...restOpts, prefix: joinPrefix(restOpts.prefix, acpGoalStartPrefix(objective)) },
    };
    const res = await startTurn(chatId, ref, nextItem, origin);
    if (this.runs.get(chatId) !== run) return res;
    if (!res?.started) {
      this.runs.delete(chatId);
      const now = this.clock() / 1000;
      const cur = this.goal(chatId);
      if (cur?.status === 'active')
        this.setGoal(chatId, { ...cur, status: 'stopped', updatedAt: now, stopReason: { kind: 'error', detail: res?.error ?? null } });
      return res;
    }
    run.turnId = res.turnId ?? null;
    return res;
  }

  /** Observe ACP events for active managed goal runs: collect reply text and drive continuation on turnEnd/closed. */
  onEvent(chatId, e) {
    const run = this.runs.get(chatId);
    if (!run || !e || e.key !== run.key) return;
    if (e.kind === 'update') {
      if (
        e.update?.sessionUpdate === 'agent_message_chunk' &&
        e.update.content?.type === 'text' &&
        (!e.turnId || !run.turnId || e.turnId === run.turnId)
      ) {
        const text = normalizeContentBlock(e.update.content)?.text;
        if (text) run.text += text;
      }
      return;
    }
    if (e.kind === 'closed') {
      this.crashed(chatId);
      return;
    }
    if (e.kind !== 'turnEnd') return;
    if (e.turnId && run.turnId && e.turnId !== run.turnId) return;
    const goal = this.goal(chatId);
    if (!goal || goal.status !== 'active' || this.currentKey(chatId) !== run.key) {
      this.runs.delete(chatId);
      return;
    }
    const now = this.clock() / 1000;
    const stop = acpStop(e.stopReason, stopErrorText(e.error));
    if (e.stopReason === 'cancelled') {
      this.runs.delete(chatId);
      this.setGoal(chatId, { ...goal, status: 'paused', updatedAt: now });
      return;
    }
    if (e.limit || isLimitError(e.error)) {
      this.runs.delete(chatId);
      this.setGoal(chatId, { ...goal, status: 'usageLimited', updatedAt: now });
      return;
    }
    if (stop.status !== 'completed' || stop.error) {
      this.runs.delete(chatId);
      this.setGoal(chatId, {
        ...goal,
        status: 'stopped',
        updatedAt: now,
        stopReason: { kind: 'error', detail: stop.error ?? null },
      });
      return;
    }
    const verdict = parseAcpGoalVerdict(run.text);
    const { goal: next, continueLoop } = acpGoalAfterTurn(goal, verdict, now);
    if (next) this.setGoal(chatId, next);
    if (!continueLoop || !next) {
      this.runs.delete(chatId);
      return;
    }
    run.turnId = null;
    run.text = '';
    this.scheduleNext(chatId, run, next);
  }

  /** Enqueue the next continuation round for an active goal run. */
  scheduleNext(chatId, run, goal) {
    const c = goal.claude ?? { iterations: 0, lastReason: null, limit: ACP_GOAL_ROUND_LIMIT };
    const text = acpGoalContinuePrompt(goal.objective, c.iterations + 1, c.limit, c.lastReason);
    void Promise.resolve()
      .then(() =>
        this.enqueue(chatId, {
          text,
          attachments: [],
          opts: { human: false, acpGoalRun: { id: run.id, key: run.key } },
        }),
      )
      .then((res) => {
        if (this.runs.get(chatId) !== run) return;
        if (res && res.action === 'failed') {
          this.runs.delete(chatId);
          const cur = this.goal(chatId);
          if (cur?.status === 'active')
            this.setGoal(chatId, {
              ...cur,
              status: 'stopped',
              updatedAt: this.clock() / 1000,
              stopReason: { kind: 'error', detail: res.error ?? null },
            });
        }
      })
      .catch((error) => {
        noteIgnored('enqueue the next ACP goal round', error);
        if (this.runs.get(chatId) !== run) return;
        this.runs.delete(chatId);
        const cur = this.goal(chatId);
        if (cur?.status === 'active')
          this.setGoal(chatId, {
            ...cur,
            status: 'stopped',
            updatedAt: this.clock() / 1000,
            stopReason: { kind: 'error', detail: String(error?.message ?? error) },
          });
      });
  }

  /** Session crashed while a goal was active: hold it paused so Resume can continue. */
  crashed(chatId) {
    this.runs.delete(chatId);
    const goal = this.goal(chatId);
    if (goal?.status === 'active') this.setGoal(chatId, { ...goal, status: 'paused', updatedAt: this.clock() / 1000 });
  }

  /** Pause an active goal (also called on Stop and Quit). */
  async pauseGoal(chatId) {
    this.runs.delete(chatId);
    const goal = this.goal(chatId);
    if (goal?.status === 'active') {
      this.setGoal(chatId, { ...goal, status: 'paused', updatedAt: this.clock() / 1000 });
      if (busy(this.state?.get(chatId))) await this.cancel?.(chatId);
    }
  }

  /** Resume a paused/stopped/blocked/limited goal with a fresh round count. */
  async resumeGoal(chatId) {
    const goal = this.goal(chatId);
    if (!goal || !canResumeClaudeGoal(goal)) return;
    const key = this.currentKey(chatId);
    if (!key) return;
    const restarted = claudeGoalRestarted(goal, this.clock() / 1000, goal.claude?.limit ?? ACP_GOAL_ROUND_LIMIT);
    const run = { id: crypto.randomUUID(), key, turnId: null, text: '' };
    this.runs.set(chatId, run);
    this.setGoal(chatId, restarted);
    this.scheduleNext(chatId, run, restarted);
  }

  /** Give a round-limited goal ACP_GOAL_EXTRA_ROUNDS more rounds and resume. */
  async extendGoal(chatId) {
    const goal = this.goal(chatId);
    if (!goal || !canExtendClaudeGoal(goal)) return;
    const key = this.currentKey(chatId);
    if (!key) return;
    const extended = claudeGoalExtended(goal, this.clock() / 1000);
    const run = { id: crypto.randomUUID(), key, turnId: null, text: '' };
    this.runs.set(chatId, run);
    this.setGoal(chatId, extended);
    this.scheduleNext(chatId, run, extended);
  }

  /** Edit the objective of an existing non-complete goal. */
  async editGoal(chatId, objective) {
    const next = acpGoalEdit(this.goal(chatId), objective, this.clock() / 1000);
    if (!next) return false;
    this.setGoal(chatId, next);
    return true;
  }

  /** Clear the goal and cancel any running turn owned by it. */
  async clearGoal(chatId) {
    this.runs.delete(chatId);
    const goal = this.goal(chatId);
    if (!goal) return;
    const wasActive = goal.status === 'active';
    this.setGoal(chatId, null);
    if (wasActive && busy(this.state?.get(chatId))) await this.cancel?.(chatId);
  }

  /** Dispatch a window/UI goal action for an ACP chat. */
  goalAction(chatId, action, arg = '') {
    switch (action) {
      case 'pause':
        return this.pauseGoal(chatId);
      case 'resume':
        return this.resumeGoal(chatId);
      case 'extend':
        return this.extendGoal(chatId);
      case 'edit':
        return this.editGoal(chatId, arg);
      case 'clear':
        return this.clearGoal(chatId);
      default:
        return Promise.reject(new Error(`Unknown goal action ${action}`));
    }
  }
}

module.exports = { AcpGoals };
