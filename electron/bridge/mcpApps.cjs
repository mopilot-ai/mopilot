// window.native.mcpApps: the cards of MCP Apps: which rows of a chat have one, a page's address while it is in view, and what the page asks of its own server (electron/app/ipc/mcpApps.cjs).
const { invoke, on } = require('./spec.cjs');

module.exports = {
  list: invoke('mcpApps:list', 1),
  open: invoke('mcpApps:open', 3),
  close: invoke('mcpApps:close', 1),
  retry: invoke('mcpApps:retry', 3),
  read: invoke('mcpApps:read', 4),
  call: invoke('mcpApps:call', 5),
  answer: invoke('mcpApps:answer', 2),
  withdraw: invoke('mcpApps:withdraw', 1),
  /** a chat's saved cards changed: read its list again */
  onChanged: on('mcpApps:changed'),
};
