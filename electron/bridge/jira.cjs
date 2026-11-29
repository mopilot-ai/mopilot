// window.native.jira: the Jira connection (the user's own site and token, kept encrypted in main; electron/platform/jiraSource.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  status: invoke('jira:status'),
  connect: invoke('jira:connect', 3),
  disconnect: invoke('jira:disconnect'),
  issue: invoke('jira:issue', 1),
};
