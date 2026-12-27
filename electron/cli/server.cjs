// The `mopilot` command line's endpoint in main: a user-only socket (a named pipe on Windows), a per-install token, and each checked command run through the exposure policy (./policy.cjs) and written to the audit log.
//
// The socket is in a fresh 0700 folder (platform/privateSocket.cjs), so another user can't connect to it; the named
// pipe's name is random and Windows' default pipe security lets other users read at most, never write a hello. The
// address and the token are in `<userData>/cli/endpoint.json` (0600, in a 0700 folder), which only this user can read.
// A connection says `hello` with the token first; anything else, a wrong token or no hello in time is refused and closed.
const { fs } = require('../platform/ports/fs.cjs');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { PrivateSocketListener } = require('../platform/privateSocket.cjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { coreCall } = require('../platform/core.cjs');
const { sameText } = require('../platform/timingSafe.cjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');
const { CliError, plan } = require('./policy.cjs');
const { sendAndWait } = require('./wait.cjs');
const { Admission, inspectPeer, sessionKey, NOT_ASKED } = require('./admission.cjs');
const { auditLimiter } = require('./auditLimit.cjs');
const { asCommandLine } = require('./origin.cjs');
const { withCliMark } = require('../../shared/cliMark.mjs');

/** The wire's version: a client that speaks another is told to update. */
const PROTOCOL = 1;
/** The longest line a client may send, in bytes (a command and its arguments; the longest text is 100 000 characters). */
const MAX_LINE = 1024 * 1024;
/** The audit log is cut over to `audit.jsonl.1` at this size. */
const AUDIT_BYTES = 1024 * 1024;
const TOKEN = /^[0-9a-f]{64}$/;
/** At most this many connections wait for their hello at once: a newer one closes the oldest silent one, so a crowd of silent connections can't lock the user's own command out. */
const MAX_PENDING = 32;
/** What a connection is told when it is closed for a newer one. */
const CROWDED = 'MoPilot was busy with too many connections that said nothing, and closed this one. Run the command again.';

/** The remote service's client for the command line (electron/remote/service.cjs CLI_METHODS). */
const CLI_CLIENT = Object.freeze({ kind: /** @type {const} */ ('cli') });

/** The folder that holds the command line's token, endpoint and audit log. */
const cliDir = (/** @type {string} */ userData) => path.join(userData, 'cli');

/** A folder only this user may list, made when missing. */
function privateDir(/** @type {string} */ dir, /** @type {NodeJS.Platform} */ platform) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform !== 'win32') fs.chmodSync(dir, 0o700);
}

/** Writes `text` as a 0600 file, whole or not at all (a temporary file renamed over it). */
function writePrivate(/** @type {string} */ file, /** @type {string} */ text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/**
 * This install's token: read from `<dir>/token`, or made once (32 random bytes) when it is missing or not one.
 * @param {string} dir @param {(n: number) => Buffer} [random]
 */
function installToken(dir, random = crypto.randomBytes) {
  const file = path.join(dir, 'token');
  try {
    const kept = fs.readFileSync(file, 'utf8').trim();
    if (TOKEN.test(kept)) return kept;
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') noteIgnored('read the command line token', error);
  }
  const token = random(32).toString('hex');
  writePrivate(file, `${token}\n`);
  return token;
}

/** Whether `given` is `token`, in time that does not depend on where they differ (platform/timingSafe.cjs). */
const sameToken = (/** @type {unknown} */ given, /** @type {string} */ token) => sameText(given, token);

/** A listener on a named pipe with a random name, in PrivateSocketListener's shape (listen() resolves with the address). */
class PipeListener {
  /** @param {{ createServer: () => net.Server, random?: (n: number) => Buffer }} o */
  constructor({ createServer, random = crypto.randomBytes }) {
    this.createServer = createServer;
    this.random = random;
    /** @type {net.Server | null} */
    this.server = null;
    /** @type {Promise<string> | null} */
    this.listening = null;
  }

  listen() {
    if (this.listening) return this.listening;
    const address = `\\\\.\\pipe\\mopilot-cli-${this.random(16).toString('hex')}`;
    const server = this.createServer();
    this.server = server;
    this.listening = new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(address, () => {
        server.off('error', reject);
        server.on('error', (error) => noteIgnored('receive a command line pipe error', error));
        resolve(address);
      });
    });
    this.listening.catch(() => {
      this.listening = null;
      this.server = null;
    });
    return this.listening;
  }

  close() {
    this.server?.close();
    this.server = null;
    this.listening = null;
  }
}

/**
 * Splits a stream's bytes into lines and hands each to `onLine`; `tooLong` once a line passes `max` bytes (nothing after is read).
 * @param {(line: string) => void} onLine @param {() => void} tooLong @param {number} [max]
 */
function lineSplitter(onLine, tooLong, max = MAX_LINE) {
  /** @type {Buffer[]} */
  let parts = [];
  let size = 0;
  let over = false;
  return (/** @type {Buffer} */ chunk) => {
    if (over) return;
    let rest = chunk;
    for (let i = rest.indexOf(10); i !== -1; i = rest.indexOf(10)) {
      parts.push(rest.subarray(0, i));
      const line = Buffer.concat(parts).toString('utf8').replace(/\r$/, '');
      parts = [];
      size = 0;
      rest = rest.subarray(i + 1);
      onLine(line);
    }
    size += rest.length;
    if (size > max) {
      over = true;
      parts = [];
      return tooLong();
    }
    if (rest.length) parts.push(rest);
  };
}

/** A result's content as the command line prints it: a JSON block parsed back to its value, text as text. */
function contentValue(/** @type {{ type: string, text?: string }[]} */ content) {
  const values = content.map((b) => {
    if (b.type !== 'text') return { type: b.type };
    try {
      return JSON.parse(/** @type {string} */ (b.text));
    } catch {
      return b.text;
    }
  });
  return values.length === 1 ? values[0] : values;
}

class CommandLineServer {
  /**
   * @param {object} o
   * @param {string} o.dir the command line's folder (cliDir(userData))
   * @param {() => { call: (client: any, method: string, params: unknown) => Promise<unknown>, ops: { reachable: (chatId: string) => boolean, adopt?: (chatId: string) => boolean } } | null | undefined} o.remote
   *   the remote service (electron/remote/service.cjs), once main has one
   * @param {() => { invoke: Function } | null | undefined} o.registry the capability registry agents' tools are in
   * @param {() => Map<string, { segments: { kind: string, nativeId: string }[], meta?: { config?: any } }> | null | undefined} o.records the chats' records
   * @param {string} [o.version] the app's version, in the welcome
   * @param {NodeJS.Platform} [o.platform]
   * @param {() => number} [o.now]
   * @param {number} [o.helloTimeoutMs]
   * @param {(n: number) => Buffer} [o.random]
   * @param {(createServer: () => net.Server) => { listen: () => Promise<string>, close: () => void }} [o.listener]
   * @param {{ append(file: string, lines: string[], opts?: { mode?: number, what?: string }): void } | null} [o.writer] the
   *   app's transcript writer, which the audit log is appended through (none: nothing is written)
   * @param {(o: { socket: net.Socket }) => Promise<{ why: string | null, chain: number[] }>} [o.peerCheck] who is connected and
   *   why it is refused outright (inspectPeer; on Windows nobody can be named, so nothing is refused here)
   * @param {(peer: { chain: number[], signal: AbortSignal }) => Promise<boolean>} [o.approve] asks the user, in the app, whether a terminal session
   *   may use the command line (an agent can't answer it, as it can't answer a card); none: every connection is refused
   * @param {(pid: number) => Promise<unknown>} [o.started] when a process started (the core's proc.started)
   * @param {() => ReturnType<typeof import('./wait.cjs').turnWatch> | null | undefined} [o.turns] the controller's turn ends (./wait.cjs)
   * @param {() => string | null} [o.canAsk] why the user can't be asked now, else null (./admission.cjs)
   * @param {(params: Record<string, unknown>) => Promise<Record<string, unknown>>} [o.start]
   *   starts a new chat with the access main decides (./capStart.cjs) and answers with its id and that access; none: no chat is started
   * @param {(chatId: string, url: string) => Promise<string | null>} [o.prRepo] why a pull request isn't the chat's repository's, else null (./prRepo.cjs); none: no pull request is bound
   */
  constructor(o) {
    this.o = o;
    this.platform = o.platform ?? process.platform;
    this.now = o.now ?? Date.now;
    this.helloTimeoutMs = o.helloTimeoutMs ?? 5000;
    // a named pipe names no peer to Node: on Windows the token and the pipe's security are the check
    this.peerCheck = o.peerCheck ?? (this.platform === 'win32' ? async () => ({ why: null, chain: [] }) : inspectPeer);
    /** who the user let in, and the question up (./admission.cjs) */
    this.admission = new Admission({
      approve: o.approve,
      started: o.started ?? ((/** @type {number} */ pid) => coreCall('proc.started', undefined, String(pid))),
      now: this.now,
      audit: (/** @type {Record<string, unknown>} */ e) =>
        e.event === 'not asked' ? this.limit.note(`not asked:${e.reason}`, e) : this.audit(e),
      listening: () => !!this.address,
      canAsk: o.canAsk,
    });
    // an idle endpoint never keeps the process alive: the app quits, and a test ends, whether or not it closed
    const createServer = () => net.createServer((socket) => this.#accept(socket)).unref();
    this.listener = o.listener
      ? o.listener(createServer)
      : this.platform === 'win32'
        ? new PipeListener({ createServer, random: o.random })
        : new PrivateSocketListener({ prefix: 'mpcli-', createServer, recordOwner: true });
    /** refusals of one kind are written once per ten seconds with a count (./auditLimit.cjs) */
    this.limit = auditLimiter({ write: (e) => this.audit(e) });
    /** connections that have not said hello yet */
    this.pending = 0;
    /** @type {Set<() => void>} what closes each of them, oldest first */
    this.silent = new Set();
    /** @type {Set<net.Socket>} */
    this.conns = new Set();
    /** @type {string | null} */
    this.token = null;
    /** @type {string | null} */
    this.address = null;
    this.endpointFile = path.join(o.dir, 'endpoint.json');
    this.auditFile = path.join(o.dir, 'audit.jsonl');
  }

  /** Listens and publishes the endpoint; resolves with the address. */
  async listen() {
    privateDir(this.o.dir, this.platform);
    this.token = installToken(this.o.dir, this.o.random);
    const address = await this.listener.listen();
    this.address = address;
    writePrivate(this.endpointFile, `${JSON.stringify({ version: PROTOCOL, address, token: this.token, pid: process.pid })}\n`);
    return address;
  }

  /** Stops listening, closes every connection and takes the endpoint down (a client then finds no app running). */
  close() {
    // allowances last while this endpoint listens: a new one asks again
    this.admission.reset();
    this.limit.flush();
    for (const s of this.conns) s.destroy();
    this.conns.clear();
    this.listener.close();
    if (this.address) {
      this.address = null;
      try {
        // only the endpoint this run published: a newer app's is left alone
        const kept = JSON.parse(fs.readFileSync(this.endpointFile, 'utf8'));
        if (kept.pid === process.pid) fs.rmSync(this.endpointFile, { force: true });
      } catch (error) {
        noteIgnored('take down the command line endpoint', error);
      }
    }
  }

  /** One line of the audit log: what ran (argument names, never their values) and how it ended. */
  audit(/** @type {Record<string, unknown>} */ entry) {
    try {
      try {
        if (fs.statSync(this.auditFile).size > AUDIT_BYTES) fs.renameSync(this.auditFile, `${this.auditFile}.1`);
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
      }
      // written in the background with the chat transcripts (electron/platform/transcriptWriter.cjs), never on the main loop
      this.o.writer?.append(this.auditFile, [`${JSON.stringify({ at: this.now(), ...entry })}\n`], {
        mode: 0o600,
        what: 'append to the command line audit log',
      });
    } catch (error) {
      noteIgnored('write the command line audit log', error);
    }
  }

  #accept(/** @type {net.Socket} */ socket) {
    // too many waiting for a hello: the oldest silent one is told why and closed for this one (a counted line, never one per connection)
    if (this.pending >= MAX_PENDING) {
      this.limit.note('refused:crowded', { event: 'refused', reason: 'too many waiting' });
      this.silent.values().next().value?.();
    }
    this.conns.add(socket);
    this.pending++;
    let helloPending = true;
    const crowded = () => refuse('crowded');
    this.silent.add(crowded);
    /** this connection said hello, was refused or left: it no longer counts as waiting */
    const helloOver = () => {
      if (helloPending) (helloPending = false), this.pending--;
      this.silent.delete(crowded);
    };
    let authed = false;
    /** set once the connection is refused or told to update: nothing it says after that is read */
    let ended = false;
    /** the token was right and the peer is being checked: what the client says meanwhile waits for the welcome */
    let checking = false;
    /** @type {string[]} */
    let waiting = [];
    /** what runs when this connection closes while it waits for the user's answer */
    /** @type {(() => void) | null} */
    let onLeft = null;
    const conn = {
      // a connection already gone when its question is up leaves it at once
      left: (/** @type {() => void} */ fn) => {
        if (socket.destroyed) fn();
        else onLeft = fn;
      },
    };
    /** @type {Set<AbortController>} */
    const calls = new Set();
    const send = (/** @type {object} */ m) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(m)}\n`);
    };
    const refuse = (/** @type {string} */ reason) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      helloOver();
      // a closure for a newer connection was counted above
      if (reason !== 'crowded') this.limit.note(`refused:${reason}`, { event: 'refused', reason });
      const message = this.#refusalText(reason);
      send({ type: 'error', error: { code: 'unauthorized', message } });
      socket.end();
      setTimeout(() => socket.destroy(), 100).unref();
    };
    const timer = setTimeout(() => refuse('no hello'), this.helloTimeoutMs);
    timer.unref();
    // who is at the other end, asked once after a right hello and never before (a check that throws is a refusal)
    const checkPeer = () =>
      Promise.resolve()
        .then(() => this.peerCheck({ socket }))
        .catch(() => ({ why: 'peer unknown', chain: [] }));
    const onLine = (/** @type {string} */ line) => {
      if (checking) return void waiting.push(line);
      if (ended || socket.destroyed || !line.trim()) return;
      /** @type {any} */
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        if (!authed) return refuse('not json');
        return send({ id: null, ok: false, error: { code: 'bad_request', message: 'That request is not JSON.' } });
      }
      if (!authed) {
        clearTimeout(timer);
        helloOver();
        if (msg?.type !== 'hello') return refuse('no hello');
        if (!sameToken(msg.token, /** @type {string} */ (this.token))) return refuse('wrong token');
        if (msg.version !== PROTOCOL) {
          ended = true;
          this.limit.note('refused:version', { event: 'refused', reason: 'version' });
          send({
            type: 'error',
            error: { code: 'version', message: 'Update the mopilot command: Settings → General → Command line tool.' },
          });
          socket.end();
          return void setTimeout(() => socket.destroy(), 100).unref();
        }
        // the token is right: the peer's own check decides; a refused client's waiting lines are never read
        checking = true;
        return void checkPeer()
          // a client that hung up during the check is not asked about
          .then(async ({ why, chain }) => why ?? (socket.destroyed ? 'gone' : await this.admission.admit(chain, conn)))
          .catch(() => 'not allowed')
          .then((why) => {
            checking = false;
            onLeft = null;
            const early = waiting;
            waiting = [];
            if (socket.destroyed) return;
            if (why) return refuse(why);
            authed = true;
            send({ type: 'welcome', version: PROTOCOL, app: this.o.version ?? '' });
            for (const l of early) onLine(l);
          });
      }
      const ac = new AbortController();
      calls.add(ac);
      void this.run(msg?.command, msg?.args, ac.signal)
        .then((result) => send({ id: msg?.id ?? null, ok: true, result }))
        .catch((error) =>
          send({
            id: msg?.id ?? null,
            ok: false,
            error: {
              code: typeof error?.code === 'string' ? error.code : 'failed',
              message: messageOf(error),
            },
          }),
        )
        .finally(() => calls.delete(ac));
    };
    socket.on(
      'data',
      lineSplitter(onLine, () => (authed ? socket.destroy() : refuse('too long'))),
    );
    socket.on('error', () => {
      /* the close handler below deals with a lost connection */
    });
    socket.on('close', () => {
      clearTimeout(timer);
      helloOver();
      this.conns.delete(socket);
      // the command line went away (Ctrl-C): nobody waits for these calls, so they stop
      for (const ac of calls) ac.abort();
      // nor for the user's answer, if it waited on one
      onLeft?.();
      onLeft = null;
    });
  }

  /**
   * What a refused command line is told. In the quiet time it learns how long is left and where the questions are logged,
   * so a user kept out by another process's questions can see why (and the wait is no secret: asking again shows it).
   * @param {string} reason
   */
  #refusalText(reason) {
    if (reason === 'crowded') return CROWDED;
    if (reason !== 'just denied') return /** @type {Record<string, string>} */ (NOT_ASKED)[reason] ?? 'MoPilot refused this connection.';
    const minutes = Math.max(1, Math.ceil((this.admission.quietUntil - this.now()) / 60_000));
    return `MoPilot asked about a command line moments ago and was told no, so it asks again in ${minutes} minute${minutes === 1 ? '' : 's'}. If you didn't see that question, another program asked: see ${this.auditFile}.`;
  }

  /**
   * Runs one command for an authenticated client, audited; resolves with its result or rejects with a coded error.
   * @param {unknown} command @param {unknown} args @param {AbortSignal} [signal]
   */
  async run(command, args, signal) {
    const started = this.now();
    const argKeys = args && typeof args === 'object' && !Array.isArray(args) ? Object.keys(args) : [];
    /** @type {Record<string, unknown>} */
    const entry = { event: 'command', command: typeof command === 'string' ? command.slice(0, 64) : null, argKeys };
    try {
      const step = plan(command, args);
      if (step.via === 'tool') entry.chat = step.chatId;
      const result =
        step.via === 'tool' ? await this.#tool(step, signal) : step.wait ? await this.#waited(step, signal) : await this.#remote(step);
      this.audit({ ...entry, outcome: 'ok', ms: this.now() - started });
      return result;
    } catch (error) {
      this.audit({ ...entry, outcome: typeof error?.code === 'string' ? error.code : 'failed', ms: this.now() - started });
      throw error;
    }
  }

  async #remote(/** @type {{ method: string, params: Record<string, unknown> }} */ step) {
    const remote = this.o.remote();
    if (!remote) throw new CliError('starting', 'MoPilot is still starting. Try again in a moment.');
    // a message it sends carries the mark that says so (shared/cliMark.mjs); a new chat first gets the access main allows it
    const marked = typeof step.params.text === 'string' ? { ...step.params, text: withCliMark(step.params.text) } : step.params;
    if (step.method !== 'chat.start') return remote.call(CLI_CLIENT, step.method, marked);
    if (!this.o.start) throw new CliError('starting', 'MoPilot is still starting. Try again in a moment.');
    return this.o.start(marked);
  }

  /** `chat send --wait` (./wait.cjs). */
  async #waited(/** @type {{ method: string, params: Record<string, unknown> }} */ step, /** @type {AbortSignal | undefined} */ signal) {
    const turns = this.o.turns?.();
    if (!turns || !this.o.remote()) throw new CliError('starting', 'MoPilot is still starting. Try again in a moment.');
    return sendAndWait({ turns, send: (params) => this.#remote({ method: step.method, params }), params: step.params, signal });
  }

  async #tool(
    /** @type {{ chatId: string, tool: string, args: Record<string, unknown> }} */ step,
    /** @type {AbortSignal | undefined} */ signal,
  ) {
    const registry = this.o.registry();
    const remote = this.o.remote();
    if (!registry || !remote) throw new CliError('starting', 'MoPilot is still starting. Try again in a moment.');
    // one `chat list` showed gets its record here too; one kept from the coding side (MoMo's) is never one the command line acts for
    const record = remote.ops.adopt?.(step.chatId) || remote.ops.reachable(step.chatId) ? this.o.records()?.get(step.chatId) : null;
    if (!record) throw new CliError('no_chat', `No chat ${step.chatId}. Run \`mopilot chat list\` for the ids.`);
    const last = record.segments.at(-1);
    if (!last) throw new CliError('no_chat', 'That chat has not started yet: send it a message first.');
    // the call is the chat's own: its current segment, so each tool's owner check and cards are the chat's
    // a pull request outside the chat's own repository is not bound from here: set_pr_monitor asks nobody for a local chat
    if (step.tool === 'set_pr_monitor') {
      const why = this.o.prRepo
        ? await this.o.prRepo(step.chatId, String(step.args.url))
        : 'MoPilot is still starting. Try again in a moment.';
      if (why) throw new CliError('not_this_repo', why);
    }
    // the card the call raises says the command line asked (./origin.cjs)
    const res = await asCommandLine(() =>
      registry.invoke(step.chatId, segmentKey(last.kind, last.nativeId), step.tool, step.args, { signal: signal ?? null }),
    );
    if (!res.ok) throw new CliError(res.error.code, res.error.message);
    return contentValue(res.content);
  }
}

module.exports = {
  CommandLineServer,
  PipeListener,
  inspectPeer,
  sessionKey,
  CLI_CLIENT,
  PROTOCOL,
  cliDir,
  installToken,
  sameToken,
  lineSplitter,
  contentValue,
};
