// window.native.ledger: the request ledger's last lines, its usage and cost summary, usage by chat, importing outside sessions' usage, and its folder (electron/app/ipc/ledger.cjs).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  recent: invoke('ledger:recent', 1),
  summary: invoke('ledger:summary', 1),
  chats: invoke('ledger:chats', 2),
  importOutside: invoke('ledger:importOutside'),
  importStatus: invoke('ledger:importStatus'),
  stopImport: invoke('ledger:stopImport'),
  onImporting: on('ledger:importing'),
  reveal: invoke('ledger:reveal'),
};
