// IPC for MCP Apps cards (electron/mcpApps): which rows of a chat have one, a fresh address for a page that comes into view, and what a page asks of its own server. A window names only the chat, the turn and the call; main reads the rest from its saved card.

/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {{ live: { mcpApps?: InstanceType<typeof import('../../mcpApps/service.cjs').McpApps> | null } }} deps
 */
function register(ipcMain, { live }) {
  // no cards service yet (the app is still starting): nothing to list, and every request is refused
  const off = { ok: false };
  ipcMain.handle('mcpApps:list', (_e, chatId) => (typeof chatId === 'string' ? live.mcpApps?.list(chatId) : undefined) ?? []);
  ipcMain.handle('mcpApps:open', (e, chatId, turnId, callId) => live.mcpApps?.open(chatId, turnId, callId, e.sender.id) ?? off);
  ipcMain.handle('mcpApps:close', (_e, url) => live.mcpApps?.close(url));
  ipcMain.handle('mcpApps:retry', (_e, chatId, turnId, callId) => live.mcpApps?.retry(chatId, turnId, callId) ?? off);
  ipcMain.handle('mcpApps:read', (_e, chatId, turnId, callId, uri) => live.mcpApps?.read(chatId, turnId, callId, uri) ?? off);
  ipcMain.handle(
    'mcpApps:call',
    (e, chatId, turnId, callId, name, args) => live.mcpApps?.call(chatId, turnId, callId, name, args, e.sender.id) ?? off,
  );
  ipcMain.handle('mcpApps:answer', (_e, id, choice) => live.mcpApps?.answer(id, choice) ?? off);
  ipcMain.handle('mcpApps:withdraw', (_e, id) => live.mcpApps?.withdraw(id));
}

module.exports = { register };
