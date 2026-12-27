// The sites whose page JavaScript the user allowed in a chat's current turn, for either browser's tools; a yes ends with its turn.
const { tokenLiveness } = require('../contract/actionGuard.cjs');

/**
 * One card per site per turn, not one per run. The thread (segment) goes on to the next turns, so a yes is kept with the
 * turn token of the call that asked. The store also listens for turn ends itself, for calls that carry no token. Tools
 * given no store remember nothing: a registration that forgets it asks for every run, never too seldom.
 */
class ScriptApprovals {
  /** @type {Map<string, { segmentId: string, origins: Set<string>, live: (() => boolean) | null }>} */
  #turns = new Map();

  /** @param {{ onTurnEnd: (fn: (chatId: string) => void) => () => void }} tabs the browser host whose chats' turns end */
  constructor(tabs) {
    /** Stops listening for turn ends (the tools were unregistered). */
    this.stop = tabs.onTurnEnd((chatId) => void this.#turns.delete(chatId));
  }

  /**
   * The sites allowed so far in the chat's current turn, to read and add to; a harness switch within the turn starts
   * empty. An answer that comes once the turn is over lands in that turn's own set, which nothing reads again. The token
   * is retired the moment the turn ends; the browser hears of the end only once its tabs let go, or not at all when the
   * next turn began meanwhile (../turnEnd.cjs).
   * @param {{ chatId: string, segmentId: string }} ctx
   */
  sites({ chatId, segmentId }) {
    let turn = this.#turns.get(chatId);
    if (turn?.segmentId !== segmentId || turn.live?.() === false)
      this.#turns.set(chatId, (turn = { segmentId, origins: new Set(), live: tokenLiveness() }));
    return turn.origins;
  }
}

module.exports = { ScriptApprovals };
