// IPC for saved secrets: the one way a typed value enters main (the composer's chips and the request_secret card), and
// Settings' list and Delete. Nothing here sends a value back.
'use strict';
const { secretName } = require('../../../shared/secretShape.mjs');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps) {
  const { live } = deps;
  const service = () => {
    const s = /** @type {any} */ (live).secrets;
    if (!s) throw new Error('Secrets are not ready yet');
    return s;
  };
  ipcMain.handle('secrets:save', (_e, chatId, list) => {
    if (!Array.isArray(list)) throw new Error('No secrets to save');
    const entries = list.map((entry) => {
      const name = secretName(entry?.name ?? '');
      // one saved before is named by its id: its value never goes to a window
      const value = entry?.from ? service().vault.valueOf(String(entry.from)) : entry?.value;
      if (entry?.from && value === null) throw new Error('That secret was deleted');
      if (!name || !value || typeof value !== 'string') throw new Error('A secret needs a name and a value');
      return { name, value };
    });
    return service().vault.saveAll(typeof chatId === 'string' && chatId ? chatId : null, entries);
  });
  ipcMain.handle('secrets:answer', (_e, id, reply) =>
    service().requests.answer(String(id), reply ? { value: typeof reply.value === 'string' ? reply.value : undefined } : null),
  );
  ipcMain.handle('secrets:list', () => service().vault.list());
  ipcMain.handle('secrets:remove', (_e, id) => service().vault.remove(String(id)));
}

module.exports = { register };
