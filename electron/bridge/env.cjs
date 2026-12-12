// window.native.env: environment setup scripts and files (electron/platform/git.cjs) and the resolved config (electron/app/ipc/environment.cjs).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  runScript: invoke('env:runScript', 2),
  write: invoke('env:write', 2),
  resolve: invoke('env:resolve', 1),
  convert: invoke('env:convert', 1),
  approve: invoke('env:approve', 3),
  skippedSetup: invoke('env:skippedSetup', 1),
  clearSkippedSetup: invoke('env:clearSkippedSetup', 1),
  sparsePresets: invoke('env:sparsePresets', 1),
  sparseSave: invoke('env:sparseSave', 2),
  sparseRemove: invoke('env:sparseRemove', 2),
  onScriptOutput: on('env:scriptOutput'),
};
