// window.native.orchestration: linked sessions, the chats one chat started (electron/session/orchestration).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  snapshot: invoke('orchestration:snapshot', 0),
  task: invoke('orchestration:task', 3),
  child: invoke('orchestration:child', 2),
  archiveFamily: invoke('orchestration:archiveFamily', 3),
  onChanged: on('orchestration:changed'),
  // the user's fallback order (electron/app/fallbackMoves.cjs): what Settings offers, and a chat's "Switch back"
  fallbackOptions: invoke('fallback:options', 0),
  fallbackSwitchBack: invoke('fallback:switchBack', 1),
};
