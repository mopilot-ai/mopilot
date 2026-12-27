// window.native.clipboard: writing and reading the clipboard (electron/app/ipc/window.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  write: invoke('clipboard:write', 1),
  writeFile: invoke('clipboard:writeFile', 1),
  readText: invoke('clipboard:readText'),
  pasteMatchStyle: invoke('clipboard:pasteMatchStyle'),
};
