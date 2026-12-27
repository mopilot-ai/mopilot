// The tab ids a browser_script sees: the host's own ids by default, or another browser's (Chrome's numbers) mapped at the edge of the script's operations.

/** The ids as the host has them (the in-app browser's). */
const IDENTITY_IDS = Object.freeze({
  out: (/** @type {string} */ _chatId, /** @type {any} */ id) => id,
  in: (/** @type {string} */ _chatId, /** @type {any} */ id) => id,
});

/**
 * A script's operations with the tab ids translated both ways: an id the script gives (`tab`, or `id` of tabs.get) goes
 * through `ids.in`, which refuses one outside the chat's group; an id an operation returns goes through `ids.out`.
 * @param {(op: string, args: any) => Promise<any>} dispatch the operations (createScriptOps)
 * @param {{ in: (chatId: string, id: any) => any, out: (chatId: string, id: any) => any }} ids
 * @param {string} chatId
 */
function edgeIds(dispatch, ids, chatId) {
  if (ids === IDENTITY_IDS) return dispatch;
  const named = (/** @type {any} */ r) => (r && typeof r === 'object' && 'id' in r ? { ...r, id: ids.out(chatId, r.id) } : r);
  return async (op, args) => {
    const a = { ...args };
    if (op === 'tabs.get') a.id = ids.in(chatId, a.id);
    else if (a.tab !== undefined && a.tab !== null) a.tab = ids.in(chatId, a.tab);
    const r = await dispatch(op, a);
    return Array.isArray(r) ? r.map(named) : named(r);
  };
}

module.exports = { edgeIds, IDENTITY_IDS };
