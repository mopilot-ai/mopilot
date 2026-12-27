// window.native.terminals: the terminal panel's tabs kept for a reload or the next start (electron/platform/terminalRestore.cjs).
const { invoke, send } = require('./spec.cjs');

module.exports = {
  take: invoke('platform:terminals:take', 1),
  save: send('platform:terminals:save', 2),
  stoppedBytes: invoke('platform:terminals:stoppedBytes'),
  clearStopped: invoke('platform:terminals:clearStopped'),
};
