// Keeping a chat's task list current: the list is only what its agent last sent, so after a run of tool calls that end with no update_task_list the agent is shown it again, as context the user doesn't see (as Claude Code does for its own list).
const { isMomoMeta } = require('../../../shared/momoChat.mjs');
const { addHook, addGuard } = require('../hookChain.cjs');
const { ToolEvents } = require('./watchdogEvents.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** Tool calls ending with the list untouched before its agent is reminded; Claude Code's own list waits 10 turns. */
const REMIND_AFTER = 10;

/**
 * Per harness family: which of a chat's calls are its own agent's (a sub-agent's don't count, since the list is not its
 * own), and how its model is given the reminder. ACP has no way to add context the user doesn't see (a message would read
 * as the user's), so it has no row and is sent nothing.
 * @type {Record<string, { own: (lane: string, controller: any) => boolean,
 *   remind: (reminder: ListReminder, chatId: string, lane: string) => void }>}
 */
const CHANNELS = {
  // Claude Code: the main lane; the chat's session asks for the reminder after its next tool call (`take`)
  claude: { own: (lane) => lane === '', remind: (reminder, chatId) => void reminder.due.add(chatId) },
  // Codex: the chat's own thread; the reminder is added to it while its turn runs
  codex: {
    own: (lane, controller) => lane === controller.requestThread(lane),
    remind: (reminder, chatId, thread) => reminder.note(chatId, thread),
  },
};

/** Counts, on the harnesses' live events, the calls a chat's own agent ends while it has a task list. */
class ListReminder {
  /**
   * @param {object} o
   * @param {any} o.orchestrator its journal holds the lists
   * @param {any} o.controller the ChatController
   * @param {() => { noteModel: (threadId: string, text: string) => Promise<unknown> } | null | undefined} o.codex
   */
  constructor({ orchestrator, controller, codex }) {
    this.orch = orchestrator;
    this.controller = controller;
    this.codex = codex;
    this.events = new ToolEvents({ controller, wanted: (chatId) => !!this.listOf(chatId) });
    /** @type {Map<string, number>} chat -> calls ended since its list was updated or last reminded of */
    this.calls = new Map();
    /** chats whose Claude Code session takes a reminder after its next tool call */
    this.due = new Set();
  }

  /** The chat's task list, or null: none, or MoMo's chats, which show none (turnBox.cjs). */
  listOf(chatId) {
    if (this.orch.unavailable || isMomoMeta(this.orch.o.chats.records.get(chatId)?.meta)) return null;
    return this.orch.journal.data.plans[chatId] ?? null;
  }

  /** The agent kept its list (update_task_list) or closed its turn (wrap_up): that call's own end isn't counted. */
  kept(chatId) {
    this.calls.set(chatId, -1);
    this.due.delete(chatId);
  }

  /** A new turn counts from the start: what the last one left uncounted or due is not about this one. */
  newTurn(chatId) {
    this.calls.delete(chatId);
    this.due.delete(chatId);
  }

  /** One live event of a harness family (ChatController.onLiveEvent). */
  event(family, e) {
    const channel = Object.hasOwn(CHANNELS, family) ? CHANNELS[family] : null;
    const read = channel && this.events.read(family, e);
    if (!read) return;
    const { chatId, signals } = read;
    // only the ends are counted, so what the reader holds of a call until its end (its input) is let go at once
    this.events.forget(chatId);
    for (const signal of signals) {
      if (signal.type !== 'end' || !channel.own(signal.lane, this.controller)) continue;
      const calls = (this.calls.get(chatId) ?? 0) + 1;
      this.calls.set(chatId, calls % REMIND_AFTER);
      if (calls === REMIND_AFTER) channel.remind(this, chatId, signal.lane);
    }
  }

  /** Adds the reminder to a Codex chat's running thread. */
  note(chatId, threadId) {
    const text = reminderText(this.listOf(chatId));
    // a Codex without thread/inject_items goes on without the reminder
    this.codex()
      ?.noteModel(threadId, text)
      .catch((error) => noteIgnored('remind a Codex model of its task list', error));
  }

  /**
   * The reminder a chat's Claude Code session is due, once, or null. Written from the list as it is now.
   * @param {string} chatId
   */
  take(chatId) {
    if (!this.due.delete(chatId)) return null;
    const list = this.listOf(chatId);
    return list ? reminderText(list) : null;
  }
}

/** @param {{ items: { content: string, status: string }[], stale?: boolean }} list */
function reminderText(list) {
  return [
    'Reminder from MoPilot, not from the user: you have made several tool calls without updating your task list, and the user follows it to see what you are doing now.',
    list.stale ? 'It is still the plan from before the user’s latest message: send the whole list for that message.' : null,
    'If it no longer matches your work, call update_task_list alongside your next tool call: finished steps completed, the one you are on in_progress, work you took on added, and the steps in the order the work happens. If it is accurate, carry on. Do not mention this reminder to the user.',
    'The list now:',
    ...list.items.map((s, i) => `${i + 1}. [${s.status}] ${s.content}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The reminder due for a chat's Claude Code session, or null: main's orchestrator may not exist yet when the session is
 * handed its tools object (app/agentTools.cjs, before app/automations.cjs registers it).
 * @param {any} orchestrator
 * @param {string} chatId
 */
function listReminderDue(orchestrator, chatId) {
  return orchestrator?.listReminder?.take(chatId) ?? null;
}

/**
 * Main's wiring: the reminder hears every harness's live events and each new turn, and update_task_list and wrap_up tell
 * it the list was kept (turnBox.cjs). Claude Code's sessions ask it for what is due through the tools object main hands
 * them (app/agentTools.cjs).
 * @param {object} o
 * @param {any} o.orchestrator
 * @param {any} o.controller
 * @param {() => any} o.codex the Codex adapter, once there is one
 */
function attachListReminder({ orchestrator, controller, codex }) {
  const reminder = new ListReminder({ orchestrator, controller, codex });
  orchestrator.listReminder = reminder;
  const quietly =
    (/** @type {(...args: any[]) => void} */ fn) =>
    (/** @type {any[]} */ ...args) =>
      void orchestrator.safely('remind an agent of its task list', () => fn(...args));
  addHook(
    controller,
    'onLiveEvent',
    quietly((family, e) => reminder.event(family, e)),
  );
  addGuard(
    controller,
    'beforeDispatch',
    quietly(({ chatId, kind }) => kind === 'turn' && reminder.newTurn(chatId)),
  );
}

module.exports = { ListReminder, attachListReminder, listReminderDue, reminderText, REMIND_AFTER };
