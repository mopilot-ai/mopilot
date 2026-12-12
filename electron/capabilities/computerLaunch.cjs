// How main starts the computer-use helper on each system: macOS opens the helper app through LaunchServices and talks
// on a unix socket; Windows spawns MoPilotComputerUse.exe (native/windows-helper) and talks on a named pipe; Linux runs
// the Node helper (native/linux-helper) on a unix socket. A spawned helper must be the process that answers.
const crypto = require('node:crypto');
const path = require('node:path');
const { openHelper } = require('./computerContract.cjs');

/** The Windows helper's exe (native/windows-helper/src/Helper/Helper.csproj AssemblyName). */
const WINDOWS_HELPER_EXE = 'MoPilotComputerUse.exe';
/** What builds a checkout's Windows helper where main looks for it. */
const WINDOWS_BUILD = 'dotnet publish native/windows-helper/src/Helper -c Release -o native/windows-helper/build';

/**
 * Where the Windows helper lives: beside the app's resources in a packaged app (not shipped yet: the switch is off), the
 * checkout's build folder otherwise.
 * @param {{ packaged?: boolean, resourcesPath?: string, repoRoot: string }} o
 */
function windowsHelperPath({ packaged = false, resourcesPath = process.resourcesPath, repoRoot }) {
  return packaged
    ? path.join(resourcesPath, 'computer-use', WINDOWS_HELPER_EXE)
    : path.join(repoRoot, 'native/windows-helper/build', WINDOWS_HELPER_EXE);
}

/** The Linux helper's entry (native/linux-helper): beside the app's resources when packaged (not shipped yet), the checkout's source otherwise. @param {{ packaged?: boolean, resourcesPath?: string, repoRoot: string }} o */
function linuxHelperPath({ packaged = false, resourcesPath = process.resourcesPath, repoRoot }) {
  return packaged
    ? path.join(resourcesPath, 'computer-use', 'linux-helper', 'bridge.mjs')
    : path.join(repoRoot, 'native/linux-helper/bridge.mjs');
}

/** What a checkout runs to build (Linux's is source: to get back) its helper. @param {string} platform */
function buildHint(platform) {
  if (platform === 'linux') return 'run git checkout -- native/linux-helper';
  return platform === 'win32' ? `run ${WINDOWS_BUILD}` : 'run node scripts/build-helper.mjs';
}

/**
 * Where a launch's helper listens: a socket in the launch's private folder on macOS; on Windows a named pipe with a
 * random name, so no other process can have made it first (the helper refuses to start if one has).
 * @param {string} dir @param {string} platform @param {() => string} [random]
 */
function helperSocketPath(dir, platform, random = () => crypto.randomBytes(16).toString('hex')) {
  return platform === 'win32' ? `\\\\.\\pipe\\mopilot-cu-${random()}` : path.join(dir, 'h.sock');
}

/**
 * Starts the helper. `until(p)`: `p`, or the helper's exit if it comes first (Windows: a helper that exits at start is
 * said at once, with what it printed, rather than after the connect timeout). `check(hello)`: throws when the helper
 * that answered is not the one launched (Windows names it by pid; on macOS the helper checks main's signature instead).
 * @param {Function} spawn @param {string} platform @param {string} appPath @param {string} configPath
 * @returns {Promise<{ until: <T>(p: Promise<T>) => Promise<T>, check: (hello: any) => void }>}
 */
async function launchHelper(spawn, platform, appPath, configPath) {
  if (platform !== 'win32' && platform !== 'linux') {
    await openHelper(spawn, appPath, configPath);
    return {
      until: (p) => p,
      check() {
        // macOS: the helper checks main's code signature and pid itself (Server.swift)
      },
    };
  }
  const launch = ['--launch', configPath];
  // Linux's helper is a script, run by this app's own binary as Node. Windows' exe is self-contained: should its bundle
  // fail to start, .NET writes why to stderr (reported below), never a dialog
  const [command, args, env] =
    platform === 'linux'
      ? [process.execPath, [appPath, ...launch], { ELECTRON_RUN_AS_NODE: '1' }]
      : [appPath, launch, { DOTNET_DISABLE_GUI_ERRORS: '1' }];
  const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env: { ...process.env, ...env } });
  let stderr = '';
  child.stderr?.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
  /** @type {Error | null} */
  let exit = null;
  /** @type {Set<(e: Error) => void>} the waits an exit ends */
  const waiting = new Set();
  /** @param {Error} e */
  const gone = (e) => {
    exit ??= e;
    for (const end of waiting) end(exit);
  };
  // listened for before the spawn is awaited: a helper that exits at once may do so in the same tick
  child.once('exit', (code) => gone(new Error(`computer-use helper exited (${code})${stderr.trim() ? `: ${stderr.trim()}` : ''}`)));
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    // every error, also one after the spawn (a failed kill), ends the launch instead of going unhandled
    child.on('error', (e) => {
      // before the spawn this fails the launch; after it, it ends whatever waits on the helper
      reject(e);
      gone(e);
    });
  });
  return {
    until: (p) =>
      new Promise((resolve, reject) => {
        let gaveUp = false;
        /** @param {Error} e */
        const end = (e) => {
          gaveUp = true;
          reject(e);
        };
        // `p` is always followed: its later failure is never unhandled, and a socket it opens after the exit is closed
        p.then((v) => (gaveUp ? /** @type {any} */ (v)?.destroy?.() : resolve(v)), reject).finally(() => waiting.delete(end));
        if (exit) end(exit);
        else waiting.add(end);
      }),
    check: (hello) => {
      if (hello?.pid !== child.pid)
        throw new Error(`the computer-use helper on the pipe (pid ${hello?.pid}) is not the one MoPilot started (pid ${child.pid})`);
    },
  };
}

module.exports = {
  WINDOWS_HELPER_EXE,
  WINDOWS_BUILD,
  windowsHelperPath,
  linuxHelperPath,
  buildHint,
  helperSocketPath,
  launchHelper,
};
