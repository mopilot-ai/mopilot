// The `mopilot` command line in main: its endpoint listens only while the user has installed the command (Settings, General) and the cli.enabled flag is on, never on Windows; Settings installs or removes the command (electron/cli).
const { execFile } = require('node:child_process');
const { CommandLineServer, cliDir } = require('../cli/server.cjs');
const { turnWatch } = require('../cli/wait.cjs');
const { cliInstaller } = require('../cli/install.cjs');
const { cliChoice, forgetEndpoint } = require('../cli/choice.cjs');
const { cappedStart } = require('../cli/capStart.cjs');
const { ALLOW_MS } = require('../cli/admission.cjs');
const { prRepoRefusal } = require('../cli/prRepo.cjs');
const { sweepStaleSockets } = require('../cli/stale.cjs');
const { describePeer, folderOf } = require('../cli/peerText.cjs');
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
/** The minutes an Allow lasts: the one constant the server's allowance uses (cli/admission.cjs). */
const ALLOW_MINUTES = ALLOW_MS / 60_000;
/** What the question says after who and where (docs/ui-copy.md). */
const QUESTION_WORDS = `Allow only if you just ran mopilot yourself. This terminal can then use it for ${ALLOW_MINUTES} minutes. Chats with Full access carry out its messages without asking.`;
const ALLOW_BUTTON = `Allow for ${ALLOW_MINUTES} minutes`;

/**
 * The question the user answers in MoPilot's own dialog (no agent can answer it, as none can answer a card): Deny is the
 * default, and it closes as a no when nobody answers in ASK_MS or the server withdraws it. It is attached to the app's
 * window (`window`: one is opened when none is), since a box without one blocks main on macOS and ignores its signal.
 * @param {Pick<import('electron').Dialog, 'showMessageBox'> | { showMessageBox: (w: any, o: import('electron').MessageBoxOptions) => Promise<{ response: number }> }} dialog
 * @param {() => any} window
 * @param {(pid: number) => Promise<unknown>} [executable]
 * @param {(pid: number) => Promise<string | null>} [folder] the folder the command runs in
 */
function askUser(dialog, window, executable = (pid) => coreCall('caps.executable', undefined, String(pid)), folder = folderOf) {
  return async (/** @type {{ chain: number[], signal?: AbortSignal }} */ { chain, signal }) => {
    const [from, where] = await Promise.all([describePeer(chain, executable), folder(chain[0])]);
    // withdrawn while its processes were named: nothing is shown
    if (signal?.aborted) return false;
    const { response } = await dialog.showMessageBox(window(), {
      type: 'warning',
      title: 'MoPilot',
      message: 'Allow a command line to control MoPilot?',
      detail: `Started by: ${from}${where ? `\nIn: ${where}` : ''}\n\n${QUESTION_WORDS}`,
      buttons: ['Deny', ALLOW_BUTTON],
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

/** `git remote -v` in `folder`, for the pull request check. */
const gitRemotes = (/** @type {string} */ folder, /** @type {NodeJS.ProcessEnv | undefined} */ env) =>
  new Promise((resolve, reject) =>
    execFile('git', ['-C', folder, 'remote', '-v'], { env, timeout: 5000, windowsHide: true }, (error, stdout) =>
      error ? reject(error) : resolve(String(stdout)),
    ),
  );

/**
 * @param {{ app: any, live: any, isFlagEnabled?: (key: string) => boolean, shellEnv?: { which?: (n: string) => string | null, childEnv?: () => NodeJS.ProcessEnv },
 *           makeServer?: (o: ConstructorParameters<typeof CommandLineServer>[0]) => Pick<InstanceType<typeof CommandLineServer>, 'listen' | 'close' | 'address'>,
 *           run?: typeof runFile, window?: () => any, dialog?: any, approve?: (peer: { chain: number[], signal?: AbortSignal }) => Promise<boolean>,
 *           platform?: NodeJS.Platform, prefs?: () => Record<string, any>, remotes?: typeof gitRemotes, sweep?: typeof sweepStaleSockets,
 *           readState?: () => { prefs?: Record<string, any> }, safeStorage?: import('../platform/secretFile.cjs').SafeStorage | null }} o
 *   `window`: the app's window, brought forward (one opened when none is), which the question is attached to; `dialog`: Electron's;
 *   `readState`: main's saved state, whose `prefs` (read only) say the access a new chat would have (`prefs` overrides); `safeStorage`: seals the user's choice to install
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
  platform = process.platform,
  readState = () => ({}),
  prefs = () => readState().prefs ?? {},
  remotes = gitRemotes,
  sweep = sweepStaleSockets,
  safeStorage = null,
}) {
  const userData = app.getPath('userData');
  // a named pipe can't name its client, so the question can't say who asks: nothing is offered on Windows for now
  const available = platform !== 'win32';
  const choice = cliChoice({ userData, safeStorage });
  let quitting = false;
  // will-quit, not before-quit: a quit the user cancels (running chats) must not leave the command line off
  app.on('will-quit', () => {
    quitting = true;
  });
  // Electron's --ozone-platform: 'x11' runs the app under XWayland even on a Wayland desktop
  const canAsk = () => cannotAsk({ quitting, ozone: app.commandLine.getSwitchValue('ozone-platform') });
  /** @type {ReturnType<typeof makeServer> | null} */
  let server = null;
  /** @type {Promise<unknown>} each sync after the one before, so a flag that flips twice ends in its last state */
  let chain = Promise.resolve();
  const apply = async () => {
    // nothing listens, and no token or endpoint file exists, until the user installs the command (and the server allows it)
    const on = isFlagEnabled('cli.enabled') && available && choice.installed();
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
        start: cappedStart({
          ops: () => live.chromePanel?.service?.ops,
          prefs,
          // the Mac's ceiling for a phone, which a script's chat obeys too (electron/remote/permissionCap.cjs)
          ceiling: () => live.chromePanel?.service?.policy?.permissionCeiling?.() ?? 'auto-review',
          remove: async (chatId) => {
            if (!live.chatDeletion) return;
            if (!live.chatDeletion.isDeleted(chatId)) await live.chatDeletion.delete(chatId);
            live.chats?.forgetDeleted(chatId);
          },
        }),
        prRepo: async (chatId, url) =>
          prRepoRefusal({ url, folder: await live.peerRuntime?.projectOf(chatId), remotes: (f) => remotes(f, shellEnv?.childEnv?.()) }),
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
    if (!on) forgetEndpoint(cliDir(userData));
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
  // sockets an earlier run left behind (a crash skips the cleanup)
  if (available) void sweep().catch((/** @type {unknown} */ error) => noteIgnored('sweep the command line sockets left over', error));
  const offered = () => isFlagEnabled('cli.enabled') && available;
  const status = () => {
    const found = installer().status();
    const kept = choice.installed();
    return {
      enabled: offered(),
      listening: !!server?.address,
      ...found,
      // the command counts as installed only once the user chose it here: a launcher in place is not the choice
      installed: found.installed && kept,
      // Remove is offered for a kept choice too: the command's file may be gone or replaced while the app still listens
      kept,
      // without a real keychain the choice can't be kept: the row says so and nothing listens
      needsKeychain: offered() && !choice.sealable(),
    };
  };
  /** @type {Promise<unknown>} Install and Remove one at a time: two windows pressing them can't interleave */
  let turn = Promise.resolve();
  const alone = (/** @type {() => Promise<any>} */ fn) => {
    const next = turn.then(fn, fn);
    turn = next.then(
      () => undefined,
      () => undefined, // the caller of this step gets its error through `next`
    );
    return next;
  };
  return {
    sync,
    /** What Settings shows: whether the endpoint listens, and where the command is. */
    status,
    /** Puts the command on the PATH and starts listening; the choice is kept only once the command is in place. */
    install: () =>
      alone(async () => {
        if (!available) throw new Error('The command line is not available on Windows yet.');
        if (!isFlagEnabled('cli.enabled')) throw new Error('The command line is not available in this build.');
        if (!choice.sealable()) throw new Error('The command line tool needs the system keychain, which is not available.');
        const inst = installer();
        await inst.install();
        try {
          choice.set();
        } catch (error) {
          await inst.uninstall();
          throw error;
        }
        await sync();
        return status();
      }),
    /** Takes the command off and closes the endpoint at once: open connections end, and the socket, token and endpoint file go. */
    uninstall: () =>
      alone(async () => {
        if (available) choice.clear();
        await sync();
        const result = await installer().uninstall();
        forgetEndpoint(cliDir(userData));
        return { ...status(), ...result, listening: false, installed: false };
      }),
  };
}

module.exports = { openCommandLine, runFile, askUser, describePeer, cannotAsk, gitRemotes, QUESTION_WORDS, ALLOW_BUTTON };
