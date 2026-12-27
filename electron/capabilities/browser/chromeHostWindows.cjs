// The Windows side of MoPilot's Chrome native messaging host (chromeNativeHost.cjs, #6672): where Chrome finds the host (the user's registry), how the host finds this run (a note beside its manifest), and the check that Google Chrome started it.
//
// - Chrome reads HKCU\Software\Google\Chrome\NativeMessagingHosts for every profile and user data folder alike, so there
//   is no narrower place to write than the user's: a scratch run that asks for the host writes there too, and belongs on a
//   machine nobody uses. The manifest names sage-mcp.exe itself, no batch file: one would have to carry the user's folder
//   names through cmd's quoting and code page. The installer's uninstaller takes the key back (build/installer.nsh).
// - sage-mcp.exe (core/crates/sage-mcp/src/chrome_host.rs) reads the same key, and beside the manifest the note of this run:
//   main's loopback address, a key, its process, and the app to start when nobody answers there. A loopback port is
//   anyone's once MoPilot has quit, so the host believes an answer only with the key, which main gives to no process but
//   that sage-mcp.exe. Main's process is what the host lets come in front of Chrome, as only a program Chrome started may.
// - The check: the process at the other end (netstat) runs that sage-mcp.exe, and a chrome.exe signed by Google started it,
//   itself or through the system's cmd.exe (Chrome's older way, and its NativeHostsExecutablesLaunchDirectly policy's). The
//   parent's pid is what Windows noted when the child started, and pids are given out again, so a parent counts only when
//   it started no later than the child.
// - It proves less than codesign on macOS: that the file Chrome runs is Google's, not the code in its memory, so a process
//   of the same user that puts code into its Chrome passes. That user can write the key and read the note as well, and is
//   out of scope on both. Where it can't be made (PowerShell refused by a policy) the host is refused, and pages carry the code.
// - Microsoft Edge looks into Chrome's key too. An extension there is turned away by its browser's name, before a signature
//   is read, and says nothing about Chrome (OTHER_BROWSER).
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { proc } = require('../../platform/ports/proc.cjs');
const { core } = require('../../platform/core.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { writeAtomic } = require('../../platform/fsutil.cjs');
const { authenticode } = require('../../platform/authenticode.cjs');
const { processStart } = require('../../platform/processIdentity.cjs');
const { system32 } = require('../../platform/windowsTools.cjs');
const { ancestryOf } = require('../mcp/socket.cjs');
const { executableOf } = require('./chromeHostLinux.cjs');

/** Where Chrome looks for the user's native messaging hosts. */
const HOSTS_KEY = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts';
/** What the host leaves beside the note when it started the app, so that it starts it once. */
const STARTING = 'starting';

/** Reading a signature takes less than the host waits for its answer (chrome_host.rs ANSWER): it asks again after a refusal, and takes silence for a MoPilot that doesn't run. */
const SIGNATURE_MS = 25_000;

const NOT_CHROME = 'the host was not started by Google Chrome';
const NO_BROWSER = 'no browser started the host';
/** A refusal that speaks of the browser that asks, not of Chrome. */
const OTHER_BROWSER = 'another browser started the host';

/**
 * Tells Chrome where the host's manifest is; resolves with whether it knows.
 * @param {{ name: string, manifest: string, execFile?: typeof proc.execFile, env?: Record<string, string | undefined> }} o
 */
function registerHost({ name, manifest, execFile = proc.execFile, env }) {
  const args = ['add', `${HOSTS_KEY}\\${name}`, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f'];
  return new Promise((resolve) => {
    execFile(system32(['reg.exe'], env), args, { timeout: 10_000, windowsHide: true }, (error) => {
      if (error) noteIgnored("register MoPilot's Chrome native messaging host", error);
      resolve(!error);
    });
  });
}

/**
 * What the host reads beside its manifest: where this run of MoPilot answers, with which key and as which process (none of
 * them once it stopped), and the app to start (none in a developer build).
 * @param {{ address?: string, key?: string | null, pid?: number, app: string | null }} note
 */
const hostNote = ({ app, ...run }) => `${JSON.stringify({ ...run, ...(app ? { app } : {}) })}\n`;

/** Does what the host can do without. @param {() => unknown} act @param {string} what */
function quietly(act, what) {
  try {
    act();
  } catch (error) {
    noteIgnored(what, error);
  }
}

/** This run is up: "Open MoPilot" starts it again once it has gone, however soon. @param {string} dir the note's folder */
const startedUp = (dir) =>
  quietly(() => fs.rmSync(path.join(dir, STARTING), { force: true }), "forget that Chrome's native host started MoPilot");

/** This run stopped, and whoever has its port from now on isn't MoPilot (the key alone would tell the host so, after a wait). @param {string} file the note @param {string | null} app */
const takeBackNote = (file, app) =>
  quietly(() => writeAtomic(file, hostNote({ app }), fs, 0o600), "take MoPilot's address back from Chrome's native host");

/** Whether `a` and `b` name one file as Windows does: in any case, a short name or a linked folder resolved. */
function sameFile(a, b, f) {
  const real = (/** @type {string} */ p) => {
    try {
      return f.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  return a.toLowerCase() === b.toLowerCase() || real(a).toLowerCase() === real(b).toLowerCase();
}

/** Whether a certificate's subject is Google's; a quoted part (a name with a comma in it) is no part of its own. @param {string} subject */
const isGoogle = (subject) => /(?:^|, )O=Google LLC(?:,|$)/.test(subject.replace(/"(?:[^"]|"")*"/g, '""'));

/** The programs whose signature was read, by path, size and time: reading one starts PowerShell, and an extension that isn't connected asks every half minute. */
const signatures = new Map();

/**
 * Whether the program at `file` is signed by Google. Rejects when that can't be read, and then asks anew the next time.
 * @param {string} file @param {{ fs: typeof fs, execFile?: typeof proc.execFile }} o @returns {Promise<boolean>}
 */
async function signedByGoogle(file, { fs: f, execFile }) {
  const { size, mtimeMs } = f.statSync(file);
  const id = `${file}|${size}|${mtimeMs}`;
  let signed = signatures.get(id);
  if (!signed) {
    const read = authenticode([file], { run: execFile, what: "the browser's", timeout: SIGNATURE_MS });
    signed = read.then(([s]) => s.status === 'Valid' && isGoogle(s.subject));
    signatures.set(id, signed);
    signed.catch(() => signatures.delete(id));
  }
  return signed;
}

/** cmd.exe as Chrome starts it: Windows', or the 32-bit one that a 32-bit Chrome gets for the same name. */
const isCommandProcessor = (/** @type {string} */ file, env) =>
  [system32(['cmd.exe'], env), system32(['..', 'SysWOW64', 'cmd.exe'], env)].some((cmd) => cmd.toLowerCase() === file.toLowerCase());

/**
 * Whether Google Chrome started the host `pid`. Returns null when it did, or why not.
 * @param {{ pid: number, execFile?: typeof proc.execFile, env?: Record<string, string | undefined>, fs?: typeof fs, addon?: ReturnType<typeof core> | null }} o
 */
async function chromeParentWindows({ pid, execFile, env, fs: f = fs, addon = core() }) {
  let child = pid;
  // the browser, or cmd.exe and then the browser
  for (const parent of ((await ancestryOf(pid, addon)) ?? []).slice(1, 3)) {
    const [born, before] = [await processStart(child, addon), await processStart(parent, addon)];
    const exe = await executableOf(parent, addon);
    if (born === null || before === null || before > born || exe === null) return NO_BROWSER;
    if (child === pid && isCommandProcessor(exe, env)) {
      child = parent;
      continue;
    }
    if (path.win32.basename(exe).toLowerCase() !== 'chrome.exe') return OTHER_BROWSER;
    try {
      return (await signedByGoogle(exe, { fs: f, execFile })) ? null : NOT_CHROME;
    } catch (error) {
      noteIgnored("read the signature of the browser that started MoPilot's Chrome native host", error);
      return NOT_CHROME;
    }
  }
  return NO_BROWSER;
}

/**
 * Windows' checks, in the macOS order: the host's file, the connection it holds, then who started it.
 * @param {{ socket: any, pid: number, binary: string, holds: typeof import('../mcp/socket.cjs').peerHolds, execFile?: typeof proc.execFile,
 *           env?: Record<string, string | undefined>, fs?: typeof fs, addon?: ReturnType<typeof core> | null }} o
 */
async function verifyHostPeerWindows({ socket, pid, binary, holds, execFile, env, fs: f = fs, addon = core() }) {
  const exe = await executableOf(pid, addon);
  if (exe === null || !sameFile(exe, binary, f)) return `process ${pid} is not MoPilot's host`;
  const held = await holds({ socket, pid, addon, platform: 'win32', execFile });
  if (held) return held;
  return chromeParentWindows({ pid, execFile, env, fs: f, addon });
}

module.exports = {
  HOSTS_KEY,
  STARTING,
  OTHER_BROWSER,
  registerHost,
  hostNote,
  startedUp,
  takeBackNote,
  isGoogle,
  chromeParentWindows,
  verifyHostPeerWindows,
};
