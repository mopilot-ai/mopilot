// window.native.lsp: the Files pane editor's language servers, started from the user's own install (electron/app/ipc/lsp.cjs).
const { invoke, send, on } = require('./spec.cjs');

module.exports = {
  open: invoke('lsp:open', 3),
  send: send('lsp:send', 2),
  close: invoke('lsp:close', 1),
  onMessage: on('lsp:message'),
  onEnded: on('lsp:ended'),
};
