// Settings > Labs in main: lists the Labs features with what each resolves to now, and stores the person's switch. Only keys in the Labs list (shared/labs.mjs) can be changed, only from the app's own windows; no tool an agent can call reaches this.
const { LABS, isLabsKey } = require('../../shared/labs.mjs');

/**
 * @param {any} ipcMain
 * @param {{ flags: any, choices: { get: () => Record<string, boolean>, set: (key: string, on: boolean) => boolean } }} deps
 */
function registerLabs(ipcMain, { flags, choices }) {
  /** Every Labs row with its effective state and what locks it, as the page draws them. */
  const list = () =>
    LABS.map((f) => ({
      ...f,
      on: flags.isEnabled(f.key),
      choice: choices.get()[f.key] ?? null,
      locked: flags.lockedBy(f.key),
    }));
  ipcMain.handle('labs:list', () => list());
  ipcMain.handle('labs:set', (_event, key, on) => {
    if (!isLabsKey(key) || typeof on !== 'boolean') throw new Error('That is not a Labs feature.');
    if (flags.lockedBy(key)) throw new Error('This feature is locked and cannot be switched here.');
    choices.set(key, on);
    // publishes the new snapshot when it changed: every window and every service that follows a flag hears of it at once
    flags.publish();
    return list();
  });
  return { list };
}

module.exports = { registerLabs };
