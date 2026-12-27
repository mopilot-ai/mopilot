// MoPilot's own `opencode serve`: one process that carries no chat, started the first time Settings or a picker asks and
// stopped after it has been idle (or with the app). It listens on 127.0.0.1 only, on a port opencode picks, and answers only
// with a password made for this run and handed to it through its environment: nothing prints, stores or logs it. The
// user's chats keep their own `opencode acp` processes (one per chat), so no chat's MCP servers share this one.
const crypto = require('node:crypto');
const { clock } = require('../../platform/ports/clock.cjs');
const { proc } = require('../../platform/ports/proc.cjs');
const { spawnGroup, killTree, appLeaving } = require('../../platform/winbin.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const START_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 15_000;
const IDLE_MS = 10 * 60_000;
const LISTENING = /listening on (http:\/\/127\.0\.0\.1:\d+)/;
const USER = 'opencode';

class OpencodeServe {
  /**
   * @param {object} o
   * @param {() => { bin: string, env: Record<string, string | undefined>, cwd: string } | null} o.resolve the binary and environment to start it with; null when opencode is not installed
   * @param {typeof globalThis.fetch} [o.fetch]
   * @param {typeof proc.spawn} [o.spawn]
   * @param {(child: any) => void} [o.kill]
   */
  constructor(o) {
    this.resolve = o.resolve;
    this.fetch = o.fetch ?? globalThis.fetch;
    this.spawn = o.spawn ?? proc.spawn;
    this.kill = o.kill ?? killTree;
    /** @type {Promise<{ origin: string, authorization: string }> | null} */
    this.starting = null;
    /** @type {any} */
    this.child = null;
    /** @type {NodeJS.Timeout | undefined} */
    this.idle = undefined;
  }

  /** The server's address and the header its requests carry, starting it when it is not running. */
  ensure() {
    this.starting ??= this.start().catch((error) => {
      this.starting = null;
      throw error;
    });
    return this.starting;
  }

  /** @returns {Promise<{ origin: string, authorization: string }>} */
  start() {
    // nobody would be left to stop it
    if (appLeaving()) return Promise.reject(new Error('MoPilot is quitting'));
    const found = this.resolve();
    if (!found) return Promise.reject(new Error('opencode is not installed'));
    const password = crypto.randomBytes(24).toString('hex');
    const env = { ...found.env, OPENCODE_SERVER_USERNAME: USER, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password };
    const child = spawnGroup(this.spawn, found.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
      cwd: found.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // it has no input to see closed when the app is gone, however the app goes
      endsWithApp: true,
    });
    this.child = child;
    const authorization = `Basic ${Buffer.from(`${USER}:${password}`).toString('base64')}`;
    return new Promise((resolve, reject) => {
      let text = '';
      let settled = false;
      const timer = clock.setTimeout(() => fail(new Error('opencode did not start its server in time')), START_TIMEOUT_MS);
      const fail = (/** @type {Error} */ error) => {
        if (settled) return;
        settled = true;
        clock.clearTimeout(timer);
        this.stop();
        reject(error);
      };
      child.stdout?.on('data', (/** @type {Buffer} */ d) => {
        if (settled) return;
        text = (text + String(d)).slice(-2000);
        const origin = LISTENING.exec(text)?.[1];
        if (!origin) return;
        settled = true;
        clock.clearTimeout(timer);
        resolve({ origin, authorization });
      });
      // its output is read for the address only: stderr is drained so a full pipe can't stop it, and never kept
      child.stderr?.resume();
      child.on('error', (/** @type {Error} */ e) => fail(e));
      child.on('exit', () => {
        if (this.child === child) this.reset();
        fail(new Error('opencode ended before its server started'));
      });
    });
  }

  reset() {
    this.child = null;
    this.starting = null;
    clock.clearTimeout(this.idle);
  }

  /** Stops the server; the next request starts another. */
  stop() {
    const child = this.child;
    this.reset();
    if (child) {
      try {
        this.kill(child);
      } catch (error) {
        noteIgnored('stop the opencode server', error);
      }
    }
  }

  /**
   * One request to the server.
   * @param {string} method @param {string} path @param {unknown} [body] @param {number} [timeoutMs]
   * @returns {Promise<{ status: number, body: any }>}
   */
  async request(method, path, body, timeoutMs = REQUEST_TIMEOUT_MS) {
    const { origin, authorization } = await this.ensure();
    clock.clearTimeout(this.idle);
    this.idle = clock.setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref?.();
    const res = await this.fetch(`${origin}${path}`, {
      method,
      headers: { authorization, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    /** @type {any} */
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed };
  }
}

module.exports = { OpencodeServe, IDLE_MS, START_TIMEOUT_MS };
