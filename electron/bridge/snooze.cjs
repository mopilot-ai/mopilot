// window.native.snooze: snooze a chat until a time, bring it back, or tell main a chat that came back was opened (electron/app/ipc/snooze.cjs). Which chats are snoozed comes with each chat's meta.
const { invoke } = require('./spec.cjs');

module.exports = {
  /** `{ ok: true, until }`, or `{ ok: false, reason }` for a time not ahead, a chat that is gone, or one waiting on the person */
  set: invoke('snooze:set', 2),
  clear: invoke('snooze:clear', 1),
  opened: invoke('snooze:opened', 1),
};
