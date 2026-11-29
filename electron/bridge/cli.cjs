// window.native.cli: Settings → General → Command line tool's status, Install and Remove (electron/app/ipc/commandLine.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  status: invoke('cli:status'),
  install: invoke('cli:install'),
  uninstall: invoke('cli:uninstall'),
};
