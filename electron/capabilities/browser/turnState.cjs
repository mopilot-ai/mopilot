// The state the browser tools keep per chat turn (script sessions, read page trees, allowed JavaScript sites), made and ended in one place for both registrations.
const { ScriptSessions, SESSION_INIT } = require('./script.cjs');
const { PageSnapshots } = require('./pageDiff.cjs');
const { ScriptApprovals } = require('./scriptApprovals.cjs');
const { callsOver } = require('./pageProblems.cjs');

/**
 * Everything a tool registration keeps for a chat's current turn, ending with that turn (and all of it on `stop`). A
 * registration takes the state from here, so it cannot hold some without ending it.
 * @param {{ onTurnEnd: (fn: (chatId: string) => void) => () => void }} tabs the browser host whose chats' turns end
 * @param {{ sessions?: InstanceType<typeof ScriptSessions>, snapshots?: InstanceType<typeof PageSnapshots>, init?: any, onEnd?: (chatId: string) => void }} [o]
 *   sessions, snapshots: the stores to use (default: new ones, the sessions made with `init`, the in-app browser's start-up data unless given); onEnd: more to end with the turn
 */
function createTurnState(tabs, { sessions, snapshots: pages, init = SESSION_INIT, onEnd } = {}) {
  const own = sessions ?? new ScriptSessions({ init });
  const snapshots = pages ?? new PageSnapshots();
  const scriptApprovals = new ScriptApprovals(tabs);
  const unlisten = tabs.onTurnEnd((chatId) => {
    callsOver(chatId);
    own.end(chatId);
    snapshots.reset(chatId);
    onEnd?.(chatId);
  });
  return {
    sessions: own,
    snapshots,
    scriptApprovals,
    stop() {
      unlisten();
      scriptApprovals.stop();
      own.endAll();
    },
  };
}

module.exports = { createTurnState };
