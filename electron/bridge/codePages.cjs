// window.native.codePages: the pull request page's reads (electron/app/ipc/codePages.cjs); the window sends a link, main picks its code host.
const { invoke } = require('./spec.cjs');

module.exports = {
  pullRequest: invoke('codePages:pullRequest', 1),
  diff: invoke('codePages:diff', 1),
};
