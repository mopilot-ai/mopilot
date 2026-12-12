// MoPilot's computer-use helper on Linux, observe-only: main starts it with a launch config, it listens on the private
// unix socket the config names, serves one connection that knows the token, and reads the desktop through Orca's
// vendored AT-SPI runtime. It exits when main exits or disconnects, or when nobody connects in time.
// A unix socket gives Node no peer credentials, so who connects is not checked: the 0700 folder, the 0600 socket and
// the token are what keep others out.
import { chmodSync, realpathSync, rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFloor, procReader } from './floor.mjs';
import { loadLaunchConfig } from './launchConfig.mjs';
import { createOrcaRuntime } from './orcaRuntime.mjs';
import { serveConnection } from './rpc.mjs';
import { createService } from './service.mjs';

/** Window positions are not readable on Wayland: accessibility reports them relative to the window. */
export const isWayland = (env) =>
  env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland' || !!(env.WAYLAND_DISPLAY || env.HYPRLAND_INSTANCE_SIGNATURE || env.SWAYSOCK);

/**
 * Starts the helper from a launch config. Resolves once it listens; `closed` resolves with why it ended.
 * @param {{ configPath: string, env?: NodeJS.ProcessEnv, uid?: number, parentPid?: () => number, procRoot?: string,
 *           python?: string, script?: string, startTimeoutMs?: number, watchMs?: number }} o
 *   everything but configPath is replaced only by tests
 */
export async function startBridge({
  configPath,
  env = process.env,
  uid = /** @type {() => number} */ (process.getuid)(),
  parentPid = () => process.ppid,
  procRoot = '/proc',
  python,
  script,
  startTimeoutMs = 30_000,
  watchMs = 1_000,
}) {
  const config = loadLaunchConfig(path.resolve(configPath), uid);
  if (parentPid() !== config.mainPid) throw new Error(`not started by the process the launch config names (${config.mainPid})`);
  const runtime = createOrcaRuntime({ dir: path.dirname(config.socket), python, script, env });
  const floor = createFloor({ mainPid: config.mainPid, selfPid: process.pid, deny: config.denyBundleIds, proc: procReader(procRoot) });
  const handle = createService({ floor, runtime, wayland: isWayland(env) });

  /** @type {net.Socket | null} */
  let connection = null;
  let authenticated = false;
  /** @type {(why: string) => void} */
  let done;
  /** @type {Promise<string>} */
  const closed = new Promise((resolve) => (done = resolve));
  const server = net.createServer((socket) => {
    // one connection at a time
    if (connection) return socket.destroy();
    connection = socket;
    serveConnection(socket, {
      token: config.token,
      handle,
      onAuthenticated: () => {
        authenticated = true;
        clearTimeout(startTimer);
      },
      onShutdown: () => close('shutdown'),
    });
    socket.on('close', () => {
      connection = null;
      if (authenticated) close('main disconnected');
    });
  });
  let ended = false;
  function close(why) {
    if (ended) return;
    ended = true;
    clearTimeout(startTimer);
    clearInterval(watch);
    runtime.stop();
    connection?.end();
    server.close();
    rmSync(config.socket, { force: true });
    done(why);
  }
  const startTimer = setTimeout(() => close('nobody connected'), startTimeoutMs);
  const watch = setInterval(() => {
    if (parentPid() !== config.mainPid) close('main exited');
  }, watchMs);

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.socket, () => resolve(undefined));
    });
    chmodSync(config.socket, 0o600);
  } catch (error) {
    close('could not listen');
    throw error;
  }
  return { close, closed };
}

/** The command line: `--launch <config>`. Exit code 65 for a launch it refuses, with why on stderr. */
export async function main(argv, { start = startBridge, exit = process.exit, log = console.error } = {}) {
  try {
    if (argv[0] !== '--launch' || !argv[1]) throw new Error('usage: bridge.mjs --launch <config>');
    const bridge = await start({ configPath: argv[1] });
    await bridge.closed;
    exit(0);
  } catch (error) {
    log(`[computer-use] ${error?.message ?? error}`);
    exit(65);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
