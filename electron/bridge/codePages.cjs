// window.native.codePages: the pull request and Issues pages' reads (electron/app/ipc/codePages.cjs); the window sends a link or a source's name, main picks who reads it.
const { invoke } = require('./spec.cjs');

module.exports = {
  pullRequest: invoke('codePages:pullRequest', 1),
  diff: invoke('codePages:diff', 1),
  mergeOptions: invoke('codePages:mergeOptions', 1),
  peek: invoke('codePages:peek', 1),
  act: invoke('codePages:act', 2),
  issues: invoke('codePages:issues', 2),
  issue: invoke('codePages:issue', 2),
};
