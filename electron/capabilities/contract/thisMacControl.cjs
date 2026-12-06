// Carries a Host chat's approved local control target through the registry and its executors.
const { AsyncLocalStorage } = require('node:async_hooks');

/** @type {AsyncLocalStorage<{ chatId: string, tool: string, full: boolean }>} */
const target = new AsyncLocalStorage();

/**
 * @param {string} chatId
 * @param {string} tool
 * @template T
 * @param {() => T} run
 * @param {{ full?: boolean }} [o] full: the user picked Full access for the chat on this Mac, so the tool runs under it
 */
const onThisMac = (chatId, tool, run, o = {}) => target.run({ chatId, tool, full: o.full === true }, run);

/** @param {string} chatId @param {string} [tool] */
function thisMacControl(chatId, tool) {
  const call = target.getStore();
  return call?.chatId === chatId && (tool === undefined || tool === call.tool);
}

/** Whether the chat's current call on this Mac runs under Full access. @param {string} chatId */
const thisMacFull = (chatId) => thisMacControl(chatId) && target.getStore()?.full === true;

module.exports = { onThisMac, thisMacControl, thisMacFull };
