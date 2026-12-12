// The only caller of Orca's vendored Linux runtime: one python process per operation, and only its four reads. There is
// no way to pass it another operation, to restore (focus) a window, or to ask it for a screenshot.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { internal, invalidParams, noWindows, refused } from './errors.mjs';

export const RUNTIME_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vendor/orca', 'runtime.py');
/** The system interpreter: the distribution's PyGObject and AT-SPI packages install only for it. */
export const SYSTEM_PYTHON = '/usr/bin/python3';
const MAX_OUTPUT = 32 * 1024 * 1024;

const FAILED = 'the accessibility runtime failed';
const timedOut = () => internal(`${FAILED}: timed out`);

/**
 * A runtime error string as the protocol's error. Only the runtime's own two explanations of a missing desktop are
 * passed on: anything else could carry names, paths or a traceback.
 */
function runtimeError(text) {
  if (text.startsWith('appBlocked(')) return refused('a password manager');
  if (text.startsWith('appNotFound(') || text.startsWith('No top-level AT-SPI window'))
    return noWindows('the app has no window visible to accessibility');
  if (text.startsWith('windowNotFound(')) return invalidParams('no window with that index');
  if (text.startsWith('unsupported_capability: ') || text.startsWith('Linux computer use requires '))
    return internal(text.split('\n')[0].slice(0, 500));
  return internal(FAILED);
}

/** Why a run that printed no reply failed, in the helper's own words. */
function silentFailure(error, stderr) {
  if (error?.killed) return timedOut();
  if (error?.code === 'ENOENT') return internal(`${FAILED}: python3 was not found`);
  if (stderr.includes('PyGObject unavailable')) return internal(`${FAILED}: PyGObject is unavailable to the system python3`);
  return internal(FAILED);
}

/**
 * Each read takes an optional deadline (`by`, epoch ms).
 * @param {{ dir: string, python?: string, script?: string, timeoutMs?: number, env?: NodeJS.ProcessEnv }} o
 *   dir: the launch's private folder, where each operation file is written
 */
export function createOrcaRuntime({ dir, python = SYSTEM_PYTHON, script = RUNTIME_SCRIPT, timeoutMs = 25_000, env = process.env }) {
  let stopped = false;
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null;
  let queue = Promise.resolve();

  const execute = (operation, by) =>
    new Promise((resolve, reject) => {
      if (stopped) return reject(internal('the helper is stopping'));
      const left = by === undefined ? timeoutMs : Math.min(timeoutMs, by - Date.now());
      // 0 would mean no timeout at all
      if (left <= 0) return reject(timedOut());
      const file = path.join(dir, `op-${randomBytes(8).toString('hex')}.json`);
      writeFileSync(file, JSON.stringify(operation), { mode: 0o600, flag: 'wx' });
      // -I: nothing from the environment or the working directory joins the interpreter's path
      const options = { env, timeout: left, killSignal: /** @type {const} */ ('SIGKILL'), maxBuffer: MAX_OUTPUT };
      child = execFile(python, ['-I', script, file], options, (error, stdout, stderr) => {
        child = null;
        rmSync(file, { force: true });
        let reply;
        try {
          reply = JSON.parse(stdout);
        } catch {
          return reject(silentFailure(error, String(stderr)));
        }
        if (reply?.ok !== true) return reject(runtimeError(String(reply?.error ?? 'unknown error')));
        resolve(reply);
      });
    });

  /** One operation at a time, in order; one with a deadline fails then, also while it still waits its turn. */
  const run = (operation, by) => {
    const result = queue.then(() => execute(operation, by));
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    if (by === undefined) return result;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(timedOut()), Math.max(0, by - Date.now()));
      result.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  };

  return {
    handshake: async (by) => (await run({ tool: 'handshake' }, by)).capabilities,
    listApps: async (by) => (await run({ tool: 'list_apps' }, by)).apps ?? [],
    listWindows: (pid, by) => run({ tool: 'list_windows', app: `pid:${pid}` }, by),
    appState: async (pid, windowIndex, by) =>
      (await run({ tool: 'get_app_state', app: `pid:${pid}`, windowIndex, noScreenshot: true, restoreWindow: false }, by)).snapshot,
    stop() {
      stopped = true;
      child?.kill('SIGKILL');
    },
  };
}
