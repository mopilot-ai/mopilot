// The `mopilot` command line in main: its endpoint listens while the cli.enabled flag is on, and Settings installs or removes the command (electron/cli).
const { execFile } = require('node:child_process');
const { CommandLineServer, cliDir } = require('../cli/server.cjs');
const { turnWatch } = require('../cli/wait.cjs');
const { cliInstaller } = require('../cli/install.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const { coreCall } = require('../platform/core.cjs');

/**
 * Why MoPilot can't ask the user now, else null. On Linux the question needs a Wayland session with the app on Wayland:
 * on an X11 desktop (or the app under XWayland) any program of the user can press the dialog's buttons (xdotool), so
 * nobody is asked. Nor while the app quits.
 * @param {{ platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, ozone?: string, quitting?: boolean }} o
 */
function cannotAsk({ platform = process.platform, env = process.env, ozone = '', quitting = false }) {
  if (quitting) return 'quitting';
  if (platform === 'linux' && (env.XDG_SESSION_TYPE !== 'wayland' || !env.WAYLAND_DISPLAY || ozone === 'x11')) return 'x11';
  return null;
}

/** How long the question waits for the user before it is a no. */
const ASK_MS = 120_000;

/**
 * The processes a connection came from, as the question names them: `mopilot ← zsh ← Terminal`, each by the file it
 * runs (a pid when that can't be read), at most five.
 * @param {number[]} chain @param {(pid: number) => Promise<unknown>} executable
 */
async function describePeer(chain, executable) {
  const names = await Promise.all(
    chain.slice(0, 5).map(async (pid) => {
      // a file that can't be read is named by its pid in the question
      const file = await executable(pid).catch((error) => (noteIgnored('name a process for the command line question', error), null));
      return typeof file === 'string' && file ? `${file.split(/[\\/]/).pop()} (${pid})` : `process ${pid}`;
    }),
  );
  return names.length ? names.join(' ← ') : 'a process MoPilot can’t name';
}

/**
 * The question the user answers in MoPilot's own dialog (no agent can answer it, as none can answer a card): Deny is the
 * default, and it closes as a no when nobody answers in ASK_MS or the server withdraws it. It is attached to the app's
 * window (`window`: one is opened when none is), since a box without one blocks main on macOS and ignores its signal.
 * @param {Pick<import('electron').Dialog, 'showMessageBox'> | { showMessageBox: (w: any, o: import('electron').MessageBoxOptions) => Promise<{ response: number }> }} dialog
 * @param {() => any} window
 * @param {(pid: number) => Promise<unknown>} [executable]
 */
function askUser(dialog, window, executable = (pid) => coreCall('caps.executable', undefined, String(pid))) {
  return async (/** @type {{ chain: number[], signal?: AbortSignal }} */ { chain, signal }) => {
    const from = await describePeer(chain, executable);
    // withdrawn while its processes were named: nothing is shown
    if (signal?.aborted) return false;
    const { response } = await dialog.showMessageBox(window(), {
      type: 'warning',
      title: 'MoPilot',
      message: 'Allow a command line to control MoPilot?',
      detail: `Started by: ${from}\n\nAllow this only if you just ran mopilot yourself. For 15 minutes, commands from this terminal session can list, start, message, stop and archive chats and run commands in their Terminal panels.`,
      buttons: ['Deny', 'Allow'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]) : AbortSignal.timeout(ASK_MS),
    });
    return response === 1;
  };
}

/** execFile as a promise, for the installer's PowerShell (Windows). */
const runFile = (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {{ env: NodeJS.ProcessEnv }} */ o) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { ...o, timeout: 30_000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
  );

/**
 * @param {{ app: any, live: any, isFlagEnabled?: (key: string) => boolean, shellEnv?: { which?: (n: string) => string | null, childEnv?: () => NodeJS.ProcessEnv },
 *           makeServer?: (o: ConstructorParameters<typeof CommandLineServer>[0]) => Pick<InstanceType<typeof CommandLineServer>, 'listen' | 'close' | 'address'>,
 *           run?: typeof runFile, window?: () => any, dialog?: any, approve?: (peer: { chain: number[], signal?: AbortSignal }) => Promise<boolean> }} o
 *   `window`: the app's window, brought forward (one opened when none is), which the question is attached to; `dialog`: Electron's
 */
function openCommandLine({
  app,
  live,
  isFlagEnabled = isEnabled,
  shellEnv,
  makeServer = (o) => new CommandLineServer(o),
  run = runFile,
  window = () => null,
  dialog = require('electron').dialog,
  approve = askUser(dialog, window),
}) {
  const userData = app.getPath('userData');
  let quitting = false;
  // will-quit, not before-quit: a quit the user cancels (running chats) must not leave the command line off
  app.on('will-quit', () => {
    quitting = true;
  });
  // Electron's --ozone-platform: 'x11' runs the app under XWayland even on a Wayland desktop
  const canAsk = () => cannotAsk({ quitting, ozone: app.commandLine.getSwitchValue('ozone-platform') });
  /** @type {ReturnType<typeof makeServer> | null} */
  let server = null;
  /** @type {Promise<void>} each sync after the one before, so a flag that flips twice ends in its last state */
  let chain = Promise.resolve();
  const apply = async () => {
    const on = isFlagEnabled('cli.enabled');
    if (on && !server) {
      const next = makeServer({
        dir: cliDir(userData),
        version: app.getVersion(),
        remote: () => live.chromePanel?.service,
        registry: () => live.capabilities,
        records: () => live.chats?.records,
        turns: () => live.controller && turnWatch(live.controller),
        writer: live.transcripts,
        approve,
        canAsk,
      });
      try {
        await next.listen();
        server = next;
      } catch (error) {
        next.close();
        noteIgnored('open the command line endpoint', error);
      }
    } else if (!on && server) {
      server.close();
      server = null;
    }
  };
  // a sync that fails (a flag that can't be read) is noted, and the next one runs
  const sync = () => (chain = chain.then(apply).catch((error) => noteIgnored('follow the command line flag', error)));
  app.on('will-quit', () => {
    server?.close();
    server = null;
  });
  const installer = () =>
    cliInstaller({
      appRoot: app.getAppPath(),
      userData,
      env: shellEnv?.childEnv?.() ?? process.env,
      which: shellEnv?.which,
      run,
    });
  return {
    sync,
    /** What Settings shows: whether the endpoint listens, and where the command is. */
    status: () => ({ enabled: isFlagEnabled('cli.enabled'), listening: !!server?.address, ...installer().status() }),
    install: () => {
      if (!isFlagEnabled('cli.enabled')) throw new Error('The command line is not available in this build.');
      return installer().install();
    },
    uninstall: () => installer().uninstall(),
  };
}

module.exports = { openCommandLine, runFile, askUser, describePeer, cannotAsk };
