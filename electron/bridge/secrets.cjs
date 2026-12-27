// window.native.secrets: saved secrets (electron/app/ipc/secrets.cjs). Values go in; none come back.
const { invoke } = require('./spec.cjs');

module.exports = {
  save: invoke('secrets:save', 2),
  answer: invoke('secrets:answer', 2),
  list: invoke('secrets:list', 0),
  remove: invoke('secrets:remove', 1),
};
