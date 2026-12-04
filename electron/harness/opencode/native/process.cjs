// One `opencode serve --stdio` process (2.x) for one chat: its password is made for this run and handed over in its
// environment only (stdio mode takes it back out of the environment its tools inherit), its address is the one line it prints,
// and its lease is its stdin: it exits when that closes, so nothing outlives MoPilot.
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { clock } = require('../../../platform/ports/clock.cjs');
const { proc } = require('../../../platform/ports/proc.cjs');
const { spawnGroup, killTree, endGroup } = require('../../../platform/winbin.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { StderrTail } = require('../../stderrTail.cjs');
const { createRedactor } = require('../../acp/redact.cjs');

const START_TIMEOUT_MS = 20_000;
const KILL_AFTER_MS = 2000;
/** How long an exited server's last output is waited for. */
const DRAIN_MS = 500;
const USER = 'opencode';

/** The address in the line a stdio server prints (`{"url":"http://127.0.0.1:<port>"}`), once the line is whole. */
function addressIn(/** @type {string} */ text) {
  for (const line of text.split('\n').slice(0, -1)) {
    const url = /"url"\s*:\s*"(http:\/\/127\.0\.0\.1:\d+)\/?"/.exec(line)?.[1];
    if (url) return url;
  }
  return null;
}

/** Emits 'exit' ({code, signal, error, stderr}) once, and 'stderr' (each chunk). */
class ServeProcess extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.command the opencode binary
   * @param {Record<string, string | undefined>} o.env
   * @param {string} o.cwd
   * @param {(command: string, args: string[], options: object) => any} [o.spawnFn] replaces the process (tests)
   * @param {string[]} [o.secrets] values in its environment that its stderr may not repeat
   */
  constructor({ command, env, cwd, spawnFn, secrets }) {
    super();
    this.command = command;
    this.env = env;
    this.cwd = cwd;
    this.spawnFn = spawnFn ?? ((c, a, opts) => spawnGroup(proc.spawn, c, a, opts));
    this.stderr = new StderrTail(2000);
    this.redact = createRedactor(secrets);
    /** @type {any} */
    this.child = null;
    /** @type {{ code: number | null, signal: string | null, error: string | null, stderr: string } | null} */
    this.exited = null;
  }

  get pid() {
    return this.child?.pid ?? null;
  }

  /** Starts it. Resolves with its address and the header every request carries. @returns {Promise<{ origin: string, authorization: string }>} */
  start() {
    const password = crypto.randomBytes(24).toString('hex');
    const authorization = `Basic ${Buffer.from(`${USER}:${password}`).toString('base64')}`;
    /** @type {Record<string, string | undefined>} */
    const env = { ...this.env, OPENCODE_PASSWORD: password };
    delete env.OPENCODE_SERVER_PASSWORD;
    const child = this.spawnFn(this.command, ['serve', '--stdio', '--port', '0'], {
      cwd: this.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    return new Promise((resolve, reject) => {
      let text = '';
      let settled = false;
      const timer = clock.setTimeout(() => {
        fail('opencode did not start its server in time');
        this.kill();
      }, START_TIMEOUT_MS);
      const fail = (/** @type {string} */ why) => {
        if (settled) return;
        settled = true;
        clock.clearTimeout(timer);
        const said = this.stderr.text.trim().split('\n').pop();
        reject(new Error(said ? `${why} · ${said}` : why));
      };
      const heard = (/** @type {string} */ words) => {
        if (!words) return;
        this.stderr.push(words);
        this.emit('stderr', words);
      };
      const gone = (/** @type {number | null} */ code, /** @type {string | null} */ signal, /** @type {string | null} */ error) => {
        if (this.exited) return;
        heard(this.redact.end());
        this.exited = { code, signal, error, stderr: this.stderr.text };
        const how = signal ?? (code === null ? null : `code ${code}`);
        fail(error ?? `opencode ended before its server started${how ? ` (${how})` : ''}`);
        this.emit('exit', this.exited);
      };
      child.stdin?.on('error', (/** @type {Error} */ e) => noteIgnored('write to opencode serve', e, ['EPIPE']));
      child.stdout?.on('data', (/** @type {Buffer} */ d) => {
        if (settled) return;
        text = (text + String(d)).slice(-4000);
        const origin = addressIn(text);
        if (!origin) return;
        settled = true;
        clock.clearTimeout(timer);
        resolve({ origin, authorization });
      });
      child.stderr?.on('data', (/** @type {Buffer} */ d) => heard(this.redact.push(d)));
      child.on('error', (/** @type {Error} */ e) => gone(null, null, String(e.message)));
      child.on('exit', (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
        // whatever it started and left running goes with it
        endGroup(child);
        // its last words can still be in the pipes: it is gone once they close, or shortly after
        const done = () => {
          clock.clearTimeout(late);
          gone(code, signal, null);
        };
        const late = clock.setTimeout(done, DRAIN_MS);
        child.once('close', done);
      });
    });
  }

  /** Ends the lease; a server still running a moment later is killed with its process group. */
  kill() {
    const child = this.child;
    if (!child) return;
    try {
      child.stdin?.end();
    } catch (error) {
      noteIgnored("close opencode serve's input", error);
    }
    clock
      .setTimeout(() => {
        if (this.exited) return;
        try {
          killTree(child);
        } catch (error) {
          noteIgnored('stop opencode serve', error, ['ESRCH']);
        }
      }, KILL_AFTER_MS)
      .unref?.();
  }
}

module.exports = { ServeProcess, addressIn, START_TIMEOUT_MS, KILL_AFTER_MS, DRAIN_MS };
