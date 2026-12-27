// Runs a scheduled task's "Only run if" command: no model, one shell command in the task's folder, decided by the command's own exit, stopped with its whole process group after the timeout and when MoPilot or a Host stops. Main and a Host both use it; the words and limits are in shared/scheduleGate.mjs.
const fs = require('node:fs');
const { spawn: nodeSpawn } = require('node:child_process');
const { endsWithProcess, killGroup } = require('./endsWithProcess.cjs');
const { GATE_TIMEOUT_MS, gateOutputText } = require('../../shared/scheduleGate.mjs');

/** More than the prompt carries, so the Test result can say it was cut; further output is dropped. */
const CAPTURE = 16_000;
/** After the command exited, how long its output pipes get to hand over what is left: a command that leaves something running in the background keeps them open for ever. */
const GRACE_MS = 250;

/** Whether `dir` is a folder that exists. @param {string} dir */
const isFolder = (dir) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;

/** The shell and its arguments that read a command: the login shell on Mac and Linux, so tools on the user's PATH are found, PowerShell on Windows. @param {string} command @param {NodeJS.Platform} [platform] @param {Record<string, string | undefined>} [env] */
/** @returns {[string, string[]]} */
function gateShell(command, platform = process.platform, env = process.env) {
  if (platform === 'win32') return ['powershell.exe', ['-NoLogo', '-NoProfile', '-Command', command]];
  return [env.SHELL || '/bin/sh', ['-lc', command]];
}

/** The commands running now (their process ids), so quitting MoPilot or stopping a Host stops them too. @type {Map<number, NodeJS.Platform>} */
const running = new Map();

/** Stops a command that is running now, with its whole group. @param {number} pid */
function stopGate(pid) {
  const platform = running.get(pid);
  if (platform && running.delete(pid)) killGroup(pid, platform);
}

/** Stops every command that is running now. */
function stopAllGates() {
  for (const pid of [...running.keys()]) stopGate(pid);
}

/** What exit 126 and 127 mean: the command could not be run, which is a failure to show, never a quiet skip. @param {number | null} code */
const unrunnable = (code) =>
  code === 127 ? 'the command wasn’t found' : code === 126 ? 'the command can’t be run (no permission to run it)' : null;

/**
 * Run the command once. Resolves, never rejects: `pass` (exit 0), `skip` (any other exit code), `timeout` (stopped after `timeoutMs`), or `error` (it could not start, was not found (127) or not allowed to run (126), or a signal ended it).
 * @param {string} command @param {string} cwd
 * @param {{ timeoutMs?: number, graceMs?: number, env?: Record<string, string>, baseEnv?: Record<string, string | undefined>, spawn?: typeof nodeSpawn, spawnSync?: Parameters<typeof killGroup>[2], isFolder?: (dir: string) => boolean, kill?: (pid: number) => void, platform?: NodeJS.Platform }} [o] `baseEnv`: the environment the command starts from (a terminal tab's here, what a Host gives its agents there; none: this process's); `env`: added to it
 * @returns {Promise<{ kind: 'pass' | 'skip' | 'timeout' | 'error', exitCode: number | null, output: string, message?: string }>}
 */
function runGate(command, cwd, o = {}) {
  const spawn = o.spawn ?? nodeSpawn;
  const platform = o.platform ?? process.platform;
  const timeoutMs = o.timeoutMs ?? GATE_TIMEOUT_MS;
  const graceMs = o.graceMs ?? GRACE_MS;
  const base = o.baseEnv ?? process.env;
  const kill = o.kill ?? ((/** @type {number} */ pid) => killGroup(pid, platform, o.spawnSync));
  return new Promise((resolve) => {
    let output = '';
    let done = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @type {NodeJS.Timeout | undefined} */
    let grace;
    /** @type {any} */
    let child;
    /** @type {(() => void) | undefined} */
    let forget;
    /** @param {Parameters<typeof resolve>[0]} r */
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      if (typeof child?.pid === 'number') running.delete(child.pid);
      forget?.();
      // what a command left running keeps nothing of ours open
      child?.stdout?.destroy?.();
      child?.stderr?.destroy?.();
      resolve(r);
    };
    // a folder that is gone is said as that, never as the shell failing to start (spawn reports it as ENOENT of the shell)
    if (!(o.isFolder ?? isFolder)(cwd)) return finish({ kind: 'error', exitCode: null, output: '', message: 'the task’s folder is gone' });
    const [file, args] = gateShell(command, platform, base);
    try {
      child = spawn(file, args, {
        cwd,
        env: { ...base, ...o.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      return finish({ kind: 'error', exitCode: null, output: '', message: String(/** @type {Error} */ (error)?.message ?? error) });
    }
    const { pid } = child;
    if (typeof pid === 'number') {
      running.set(pid, platform);
      // also after the quit limit, which ends the app without the rest of its quit
      forget = endsWithProcess(() => stopGate(pid));
    }
    // whole characters: one split over two chunks is not broken
    child.stdout?.setEncoding?.('utf8');
    child.stderr?.setEncoding?.('utf8');
    const take = (/** @type {string} */ d) => {
      if (output.length < CAPTURE) output += String(d).slice(0, CAPTURE - output.length);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (/** @type {Error} */ error) => finish({ kind: 'error', exitCode: null, output, message: error.message }));
    /** @param {number | null} code @param {string | null} signal */
    const decide = (code, signal) => {
      if (signal) return finish({ kind: 'error', exitCode: null, output, message: `it was stopped by ${signal}` });
      const why = unrunnable(code);
      if (why) return finish({ kind: 'error', exitCode: code, output, message: why });
      finish({ kind: code === 0 ? 'pass' : 'skip', exitCode: code, output });
    };
    // the command's own exit decides: its pipes may stay open for ever (something it left running), so they get a short while to hand over the rest
    child.on('exit', (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
      if (done) return;
      clearTimeout(timer);
      grace = setTimeout(() => decide(code, signal), graceMs);
      grace.unref?.();
    });
    child.on('close', (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
      // the pipes closed with the command: nothing more is coming (also when no exit was seen first)
      decide(code, signal);
    });
    timer = setTimeout(() => {
      if (typeof child.pid === 'number') kill(child.pid);
      finish({ kind: 'timeout', exitCode: null, output });
    }, timeoutMs);
    timer.unref?.();
  });
}

/** What the Test button shows: the result with its output cut to what a prompt would carry. @param {Awaited<ReturnType<typeof runGate>>} r */
const testResult = (r) => ({ ...r, output: gateOutputText(r.output) });

module.exports = { runGate, gateShell, testResult, stopAllGates };
