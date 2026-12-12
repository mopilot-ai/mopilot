// How a MoMo routine's run reaches the user (#2139, #6243): its result, or why it didn't finish, goes to MoMo's main chat either as a note (the `momo.routineCards` flag on: the mechanism its nudges use, electron/momo/routineCardNote.cjs — shown as MoMo's, starts no model turn, never read back as the user's words) or, off, as a message no human wrote (session/authoredInput.cjs: a card with the routine's name and its paragraph, never the text the model is sent; such a message can't start anything, requireUserTurn, and tells the model to say it in a line or two). Nothing is written while MoMo isn't allowed, is paused or is being reset; on the message path, one that can't be sent (or that the main chat's harness refused to start) is noted, never the run's failure. A run Pause stopped says nothing: the user just paused. The flag is read live on every report. The Host's own reporter (host/src/momoRuns.mjs) passes neither `cardsOn` nor `writeNote`, so it always takes the message path, unchanged.
const { authoredOr } = require('../session/authoredInput.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { routineReportText } = require('../../shared/modelFraming.mjs');
const { routineNote } = require('./routineCardNote.cjs');

/** What the model is sent for a routine's run: the outcome as data, and what to do with it (shared/modelFraming.mjs, which every client reads back). */
function reportText(/** @type {string} */ name, /** @type {boolean} */ completed, /** @type {string} */ text) {
  return routineReportText(name, completed, text);
}

/**
 * @param {object} o
 * @param {() => boolean} o.allowed MoMo is on for the signed-in account
 * @param {() => boolean} o.held MoMo is paused or being reset: nothing is written
 * @param {() => Promise<string | null>} o.mainChatId MoMo's main chat (made when there is none yet), or null when there is none
 * @param {(chatId: string, item: object) => Promise<any>} o.send through the ChatController (the flag-off path)
 * @param {(chatId: string, text: string, show: { by: string, title: string, body?: string | null }) => object} [o.authored]
 *   the input to send that no human wrote, with how windows show it (the flag-off path)
 * @param {() => boolean} [o.cardsOn] the `momo.routineCards` flag, read live on every report; omitted (the Host) means always off
 * @param {(chatId: string, note: object) => boolean} [o.writeNote] appends the note to the chat's meta.notes and tells
 *   every window, returning whether it did (the flag-on path); omitted (the Host) means the flag-on path is never taken
 * @param {(chatId: string) => string | null} [o.lastTurnOf] the chat's last known turn id (electron/session/goalOutcomeNotes.cjs),
 *   so the note places without a whole-history read; omitted (the Host) leaves it turnId-less, as before this
 * @param {() => number} [o.now]
 * @returns {(r: { name: string, completed: boolean, text: string, chatId?: string | null, reason?: string | null }) => Promise<boolean>} whether the main chat was told
 */
function createRoutineReporter({ allowed, held, mainChatId, send, authored, cardsOn, writeNote, lastTurnOf, now = Date.now }) {
  // chatId/reason (#6347): read by this flag-on path below to gate the note's Open Sources link; the flag-off
  // message path never had a card to put them on, so it keeps ignoring them, exactly as before
  return async ({ name, completed, text, chatId = null, reason = null }) => {
    if (allowed() !== true || held()) return false;
    try {
      const main = await mainChatId();
      if (!main) return false;
      if (cardsOn?.() === true && writeNote)
        return writeNote(main, routineNote({ name, completed, text, at: now(), turnId: lastTurnOf?.(main) ?? null, chatId, reason }));
      const item = authoredOr(authored, main, reportText(name, completed, text), {
        by: 'momo',
        title: `“${name}” ${completed ? 'finished' : 'didn’t finish'}`,
        body: text,
      });
      const sent = /** @type {any} */ (await send(main, item));
      // a message the chat held (its brain is at its limit) goes later; one that couldn't start is lost
      if (sent?.started === false && !sent.held && !sent.discarded)
        throw new Error(`The message didn’t start: ${sent.error ?? 'the harness refused it'}`);
      return true;
    } catch (error) {
      noteIgnored("tell MoMo's main chat of a routine's result", error);
      return false;
    }
  };
}

module.exports = { createRoutineReporter, reportText };
