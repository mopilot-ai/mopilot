// window.native.accountMeta: the names and pauses the user gave saved logins, and the usage history kept for them (electron/app/ipc/accountMeta.cjs).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  list: invoke('accountMeta:list'),
  set: invoke('accountMeta:set', 3),
  onChanged: on('accountMeta:changed'),
  history: invoke('usageHistory:list'),
  onHistoryChanged: on('usageHistory:changed'),
};
