// Where a Host keeps its files: one data dir per Host, with the socket (a named pipe on Windows) and lock derived from it so two Hosts never share either.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A unix socket path must fit sockaddr_un (104 bytes on macOS, 108 on Linux). */
const MAX_SOCKET_PATH = 100;
/**
 * The loopback ports a Windows Host's SSH forward is picked from: below Windows' dynamic range (49152 and up), where outgoing connections and
 * the ranges Hyper-V, WSL and Docker reserve usually are. A reserved one can still land here; the Host then says so (server.mjs).
 */
const FORWARD_PORT_BASE = 40000;
const FORWARD_PORT_SPAN = 9000;

/** Whether `p` names a Windows named pipe (`\\.\pipe\…`), which is no file: nothing is made, removed or narrowed at it. @param {string} p */
export const isPipe = (p) => /^\\\\[.?]\\pipe\\/i.test(p);

/**
 * A Windows Host: its data in %LOCALAPPDATA%, its config in %APPDATA% (Windows has no XDG), and a named pipe for its socket, since Node
 * listens on no unix socket there. The pipe's name is keyed on the data dir (case-folded, as Windows paths are), so two Hosts never share
 * one; Windows lets only the pipe's creator add instances to a name in use, so a running Host's name is not taken over. Win32-OpenSSH
 * forwards no pipe, so the SSH tunnel's far end is a loopback port, keyed on the data dir too (`MOPILOT_HOST_PORT` names another).
 * @param {{ dataDir?: string, env: NodeJS.ProcessEnv, home: string }} o
 */
function windowsPaths({ dataDir, env, home }) {
  const win = path.win32;
  const local = env.LOCALAPPDATA || win.join(home, 'AppData', 'Local');
  const roaming = env.APPDATA || win.join(home, 'AppData', 'Roaming');
  const fallbackData = win.join(local, 'mopilot-host');
  const data = win.resolve(dataDir || env.MOPILOT_HOST_DATA || fallbackData);
  const same = data.toLowerCase() === win.resolve(fallbackData).toLowerCase();
  const configDir = same ? win.join(roaming, 'mopilot-host') : win.join(data, 'config');
  const key = createHash('sha256').update(data.toLowerCase()).digest();
  const asked = Number(env.MOPILOT_HOST_PORT);
  const forwardPort =
    Number.isInteger(asked) && asked > 0 && asked < 65536 ? asked : FORWARD_PORT_BASE + (key.readUInt32BE(0) % FORWARD_PORT_SPAN);
  return {
    dataDir: data,
    configDir,
    socketPath: `\\\\.\\pipe\\mopilot-host-${key.toString('hex').slice(0, 12)}`,
    lockPath: win.join(data, 'host.lock'),
    forward: { host: '127.0.0.1', port: forwardPort },
  };
}

/**
 * @param {{ dataDir?: string, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, home?: string, tmp?: string, uid?: number }} [o]
 * @returns {{ dataDir: string, configDir: string, socketPath: string, lockPath: string, forward?: { host: string, port: number } }} `forward`: a Windows Host's loopback listener for the SSH tunnel (none elsewhere: the tunnel forwards the socket itself)
 */
export function createPaths({
  dataDir,
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  tmp = os.tmpdir(),
  uid = process.getuid?.() ?? -1,
} = {}) {
  if (platform === 'win32') return windowsPaths({ dataDir, env, home });
  const fallbackData =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'mopilot-host')
      : path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'mopilot-host');
  const data = path.resolve(dataDir || env.MOPILOT_HOST_DATA || fallbackData);
  // The default Host and the same folder spelled out are one Host: the installed unit starts the server with --data-dir <the default>,
  // while `pair`, `status` and `login` typed later give no flag, and the code they print must be the one the server checks. Only another
  // folder has a config of its own, inside it, so two Hosts never share a key or a pairing.
  const configDir =
    data === path.resolve(fallbackData)
      ? path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'mopilot-host')
      : path.join(data, 'config');
  const direct = path.join(data, 'host.sock');
  // a deep data dir would overflow sockaddr_un: key the short path on the data dir so another dir gets another socket, in a folder of this user's own (a name in a shared temp folder is one another user can take first: see `ensureSocketDir`)
  const socketPath =
    direct.length <= MAX_SOCKET_PATH
      ? direct
      : path.join(
          env.XDG_RUNTIME_DIR || tmp,
          `mopilot-host-${uid}`,
          `${createHash('sha256').update(data).digest('hex').slice(0, 12)}.sock`,
        );
  return { dataDir: data, configDir, socketPath, lockPath: path.join(data, 'host.lock') };
}

/**
 * The command that closes a Windows Host's data folder to everyone but this user (chmod does nothing there): a folder outside the profile,
 * such as `C:\mopilot`, would otherwise inherit its parent's access (on `C:\`, any signed-in user may change what is under it).
 * @param {string} dir @param {NodeJS.ProcessEnv} env
 */
export function privateFolderCommand(dir, env) {
  const user = env.USERDOMAIN ? `${env.USERDOMAIN}\\${env.USERNAME}` : String(env.USERNAME);
  return { bin: 'icacls.exe', args: [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '/Q'] };
}

/**
 * Makes the folder a Host's socket is in, owner-only; a folder that is there already must be a real folder of this user's, closed to others. A name another user made first (a link, their folder, an open one) is refused: a socket in it could be taken or listened on by them.
 * @param {string} dir @param {{ uid?: number, fsApi?: Pick<typeof fs, 'lstatSync' | 'mkdirSync'> }} [o]
 */
export function ensureSocketDir(dir, { uid = process.getuid?.() ?? -1, fsApi = fs } = {}) {
  /** @type {import('node:fs').Stats | null} */
  let stat = null;
  try {
    stat = fsApi.lstatSync(dir);
  } catch (e) {
    if (/** @type {any} */ (e).code !== 'ENOENT') throw e;
  }
  if (!stat) {
    fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return;
  }
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0)
    throw new Error(
      `${dir} is not a private folder of this user's (a socket in it could be taken by another user); remove it, or give the Host a shorter --data-dir.`,
    );
}
