// window.native.codeHosts: connecting the code hosts MoPilot reaches with the user's own token (electron/platform/codeHost/connections.cjs); the window sees an account's last four characters, never its token.
const { invoke } = require('./spec.cjs');

module.exports = {
  kinds: invoke('codeHosts:kinds'),
  list: invoke('codeHosts:list'),
  connect: invoke('codeHosts:connect', 1),
  disconnect: invoke('codeHosts:disconnect', 1),
};
