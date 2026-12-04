// window.native.attention: the feed of chats that need the person (electron/app/ipc/attention.cjs).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  list: invoke('attention:list'),
  /** one finished or failed entry, or all of them with no chat id */
  dismiss: invoke('attention:dismiss', 1),
  onChanged: on('attention:changed'),
};
