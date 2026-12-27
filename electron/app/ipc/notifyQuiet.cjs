// What makes notifications quieter or their own, wired to main once the chats are open: muted chats (app/noticeMutes.cjs), sounds (app/notifySounds.cjs), and the turns that keep the Mac awake.
'use strict';
const path = require('node:path');
const { addHook } = require('../../session/hookChain.cjs');
const { createNoticeMutes, savedProjects } = require('../noticeMutes.cjs');
const { createNotifySounds } = require('../notifySounds.cjs');
const { soundExtensions, SOUND_KINDS } = require('../../../shared/notifySound.mjs');

function register(
  ipcMain,
  { live, readState, app, dialog, shell, BrowserWindow },
  { platform = process.platform, libraryDir = undefined, run = undefined } = {},
) {
  const prefs = () => readState()?.prefs;
  const userData = () => app.getPath('userData');
  const mutes = createNoticeMutes({
    live,
    prefs,
    chatProject: (id) => live.chatProjects.chatProject(id),
    projects: () => savedProjects(userData())(),
  });
  live.noticeMutes = mutes;
  if (live.sessions)
    addHook(live.sessions, 'publish', (/** @type {{ chatId: string, patch: { turn?: string } }} */ { chatId, patch }) => {
      if (patch.turn === undefined) return;
      // learnt as the turn starts, so a project's mute holds for the notices this turn raises
      if (patch.turn === 'running') void mutes.learn(chatId);
      live.alwaysOn?.turnsChanged(patch.turn === 'crashed');
    });

  /** @type {ReturnType<typeof createNotifySounds> | null} */
  let sounds = null;
  const soundsNow = () => {
    sounds ??= createNotifySounds({
      dir: path.join(userData(), 'notify-sounds'),
      prefs,
      platform,
      libraryDir,
      run,
      beep: () => shell.beep(),
    });
    return sounds;
  };
  live.notifySounds = { of: (kind) => soundsNow().of(kind), settle: (saved) => soundsNow().settle(saved) };

  ipcMain.handle('notifySound:system', () => soundsNow().system());
  ipcMain.handle('notifySound:play', (_e, choice) => soundsNow().preview(choice));
  ipcMain.handle('notifySound:pick', async (e, kind) => {
    if (!SOUND_KINDS.includes(kind)) throw new Error('Unknown notification kind');
    const window = BrowserWindow.fromWebContents(e.sender);
    const options = { properties: ['openFile'], filters: [{ name: 'Sounds', extensions: soundExtensions(platform) }] };
    const picked = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
    const from = picked.canceled ? null : picked.filePaths[0];
    if (!from) return false;
    const choice = soundsNow().keep(kind, from);
    try {
      await soundsNow().install(choice);
    } catch (error) {
      soundsNow().settle(prefs());
      throw error;
    }
    // main saves it, so the file and the choice that names it are never apart
    live.patchPrefs({ notifySounds: { ...prefs()?.notifySounds, [kind]: choice } });
    return true;
  });
}

module.exports = { register };
