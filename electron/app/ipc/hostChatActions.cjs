// What the person does to a running chat on a machine (switch its agent, its goal, its agent's own mode or setting), registered through the Host access gate; each reaches the machine now or fails.
const { switchChat } = require('../../host/remoteSwitch.cjs');
const { goalChat } = require('../../host/remoteGoal.cjs');
const { setChatMode } = require('../../host/remoteChatModes.cjs');

/** @param {{ handle: (channel: string, fn: (...args: any[]) => any) => void, deps: any, service: () => any }} o */
function registerHostChatActions({ handle, deps, service }) {
  // the Host holds the pick until the chat's next message
  handle('host:chatSwitch', (chatId, pick) => switchChat(deps?.live, chatId, pick));
  // the goal bar's action, run by the chat's agent on its machine
  handle('host:chatGoal', (chatId, what) => goalChat(deps?.live, chatId, what));
  handle('host:chatMode', (chatId, what) => setChatMode(deps?.live, (id) => service().row(id), String(chatId ?? ''), what));
}

module.exports = { registerHostChatActions, registeredBy: 'host' };
