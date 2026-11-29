// window.native.terminalChats: agents' own CLIs as chats, in terminals main owns (electron/app/ipc/terminalChats.cjs).
const { invoke, send, on } = require('./spec.cjs');

module.exports = {
  agents: invoke('terminalChats:agents'),
  list: invoke('terminalChats:list'),
  create: invoke('terminalChats:create', 2),
  start: invoke('terminalChats:start', 2),
  attach: invoke('terminalChats:attach', 1),
  write: send('terminalChats:write', 2),
  resize: send('terminalChats:resize', 3),
  stop: invoke('terminalChats:stop', 1),
  rename: invoke('terminalChats:rename', 2),
  onState: on('terminalChats:state'),
  onData: on('terminalChats:data'),
};
