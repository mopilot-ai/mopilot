// Windows and Linux: whether a copy stages its own update, and the published package offered in the browser when it cannot.
const { dialog, shell: systemShell } = require('../platform/ports/electronApi.cjs').api;
const shell = require('../capabilities/browser/userChrome.cjs').userShell(systemShell);
const { noteIgnored, messageOf } = require('../ignored.cjs');
const { windowsInstaller } = require('./windowsInstaller.cjs');
const { linuxInstaller } = require('./linuxInstaller.cjs');

/**
 * The installer a Windows or Linux copy updates itself with, like macOS (a per-user NSIS install, a user-owned .tar.gz),
 * or null when it cannot replace itself (a per-machine install, a .deb, an AppImage): that copy is offered the package
 * here, and running it leaves the app and its chats as they are until the user installs it.
 * @param {{ getPath: (name: 'exe' | 'userData') => string }} app
 */
const desktopInstaller = (app, platform = process.platform) => (platform === 'win32' ? windowsInstaller(app) : linuxInstaller(app));

/** What a ready state offers for the feed's update on Windows: its installer's address. */
const installerOffer = (update) => ({
  version: update.name,
  notes: update.notes,
  url: update.url,
  ...(update.rollback && { rollback: update.rollback }),
});

/**
 * A Windows or Linux copy whose installer found it cannot install updates itself (an unsigned build, a feed without the
 * package's checksum) is offered the package in the browser from then on, as a copy that never could.
 * @param {{ current: (context: object) => boolean, set: (patch: object) => unknown, installer: unknown, manual: boolean,
 *   stagedArtifact: { stage?: { cancel: () => void } } | null }} updater
 * @param {object} context
 * @param {{ url: string, name: string, notes: string }} update
 */
function offerPackage(updater, context, update) {
  if (!updater.current(context)) return;
  updater.stagedArtifact?.stage?.cancel();
  updater.stagedArtifact = null;
  updater.installer = null;
  updater.manual = true;
  updater.set({ status: 'ready', manual: true, available: installerOffer(update), error: null, checkedAt: Date.now() });
}

/**
 * Read the feed ourselves; a newer version is offered as an installer download.
 * @param {{ state: object, set: (patch: object) => unknown, current: (context: object) => boolean,
 *   authHeaders: (channel: string) => Promise<Record<string, string>>,
 *   readFeed: (context: object, headers: Record<string, string>) => Promise<{ url: string, name: string, notes: string } | null> }} updater
 *   the updater (electron/updates/updater.cjs)
 * @param {{ generation: number, channel: string }} context
 */
async function checkInstallerFeed(updater, context) {
  updater.set({ status: 'checking', error: null });
  try {
    const headers = await updater.authHeaders(context.channel);
    if (!updater.current(context)) return updater.state;
    const update = await updater.readFeed(context, headers);
    if (!updater.current(context)) return updater.state;
    if (!update) return updater.set({ status: 'idle', checkedAt: Date.now() }), updater.state;
    updater.set({ status: 'ready', available: installerOffer(update), checkedAt: Date.now() });
  } catch (e) {
    if (updater.current(context)) updater.set({ status: 'error', error: messageOf(e), checkedAt: Date.now() });
  }
  return updater.state;
}

/**
 * Open the installer's download in the browser; the app keeps running until it's run. When no browser opens, say so,
 * with the address to download it from by hand, unless the offer changed meanwhile (`current`).
 * @param {string} url
 * @param {() => boolean} current
 */
function openInstaller(url, current) {
  return shell.openExternal(url).then(
    () => true,
    async (error) => {
      if (!current()) {
        noteIgnored('open an obsolete update download', error);
        return false;
      }
      await dialog.showMessageBox({
        type: 'error',
        message: 'Could not open the update download',
        detail: `${messageOf(error)}\n\nDownload the update from:\n${url}`,
        buttons: ['OK'],
      });
      return false;
    },
  );
}

module.exports = { checkInstallerFeed, installerOffer, openInstaller, desktopInstaller, offerPackage };
