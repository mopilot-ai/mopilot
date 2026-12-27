// window.native.resources: what agents, terminals and tabs on this Mac cost, ending one, the app's leftover folders and this Mac's free disk and memory (electron/app/ipc/resources.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  sample: invoke('resources:sample'),
  endAgent: invoke('resources:endAgent', 2),
  endTerminal: invoke('resources:endTerminal', 2),
  leftovers: invoke('resources:leftovers'),
  reveal: invoke('resources:reveal', 1),
  health: invoke('resources:health'),
};
