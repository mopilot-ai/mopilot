// Whether a chat's current turn carries the user's word (#2249): the user started it and nothing but their own input has entered it since. The gates that act on the user's word (start_session, hand-offs, offers) read isUserTurn; whether someone is there to answer a card (attendance) reads `human` / `userEngaged` as before. ChatController.dispatch marks a turn with withInput as input reaches it.

const { noteIgnored } = require('../ignored.cjs');
const { handedOver } = require('../../shared/secretShape.mjs');

/** Whether `turn` (SessionState.activeTurn) is the user's: started by them, with no input since that no human wrote. */
const isUserTurn = (/** @type {any} */ turn) => !!turn && turn.human === true && turn.nonHuman !== true;

/** Attendance, distinct from authority: the user started or steered this turn, even if automatic input also entered it. */
const turnHasPerson = (/** @type {any} */ turn) => !!(turn?.human || turn?.userEngaged);

/**
 * The turn once `item` entered it: input no human wrote (a peer message, MoPilot's own text) makes it no longer the
 * user's, for the rest of the turn; the user's own input leaves it as it is. A handoff prefix is MoPilot's own text.
 * @param {any} turn @param {any} item
 */
const withInput = (turn, item) =>
  !turn || turn.nonHuman === true || (item?.opts?.human === true && !item.opts.prefix && !item.peer) ? turn : { ...turn, nonHuman: true };

/**
 * What a turn's completion says of the turn that ended (ChatController.end, read before it clears activeTurn): its id,
 * and whether a person took part (started it, or wrote into it), so a linked session's turn then wakes no parent
 * (orchestration/reportRoute.cjs, Claude Desktop's turnInput.person).
 * @param {any} turn
 */
const endedTurn = (turn) => ({ turnId: turn?.id ?? null, person: turnHasPerson(turn), ...(turn?.silent === true ? { silent: true } : {}) });

/**
 * Tells the turn-finished hook (every service that follows a turn's end) that a turn ended; a failing hook is noted, never thrown.
 * A silent turn, one main started on its own (a compaction of a long idle chat, session/idleCompaction.cjs), is told to none
 * of them: no one asked for it and no one is there, so nothing notifies, marks unread, wakes a parent, runs a routine or keeps
 * awake. What waited for the chat to be free is told through `onFreed` instead (orchestration's queue, wake-ups and stops).
 * Its reply goes on from here to other agents (the chat that asked, a parent, the command line, a helper's prompt), so it names
 * no saved secret's file: that is for the chat's own agent.
 * @param {{ onFinished: (completion: any) => unknown, onFreed?: (chatId: string) => unknown }} hooks @param {{ silent?: boolean, chatId: string }} completion
 */
function finishTurn(hooks, completion) {
  const failed = (/** @type {unknown} */ error) => noteIgnored('run the turn-finished hook', error);
  try {
    Promise.resolve(completion.silent ? hooks.onFreed?.(completion.chatId) : hooks.onFinished(handedOver(completion))).catch(failed);
  } catch (error) {
    failed(error);
  }
}

module.exports = { isUserTurn, turnHasPerson, withInput, endedTurn, finishTurn };
