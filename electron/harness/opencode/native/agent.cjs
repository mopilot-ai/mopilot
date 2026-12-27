// An opencode 2.x chat on MoPilot's own `opencode serve`, behind the same face an ACP agent shows its host (acp/agent.cjs):
// the host asks `session/*` and gets session updates and permission requests back, so transcripts, cards, tools and
// cross-chat routing are the ones every ACP chat has. Everything of the server's protocol and ids stays in this folder.
const { EventEmitter } = require('node:events');
const { clock } = require('../../../platform/ports/clock.cjs');
const { userError } = require('../../../../shared/userError.mjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { inbound } = require('../../../../shared/secretInbound.cjs');
const { RpcError } = require('../../acp/rpc.cjs');
const { binStamp } = require('../../acp/agent.cjs');
const { ServeProcess } = require('./process.cjs');
const { createClient } = require('./client.cjs');
const { followEvents } = require('./events.cjs');
const catalogs = require('./catalog.cjs');
const { folded, translate, gapped, abandoned, CHILD_METHOD } = require('./translate.cjs');
const { askPermission, askForm } = require('./asks.cjs');
const { promptTurn, settleTurn } = require('./turn.cjs');
const { catchUp } = require('./resync.cjs');
const { forkSession, restoreSession, unrestoreSession, inGit } = require('./fork.cjs');

const MIN_MAJOR = 2;
const MCP_WAIT_MS = 10_000;
const MCP_POLL_MS = 50;
/** How many times a catch-up that fails is tried again. */
const RESYNC_TRIES = 3;
const RESYNC_WAIT_MS = 1000;
const RELOAD_ON = new Set(['model.updated', 'agent.updated', 'command.updated', 'skill.updated', 'provider.updated']);

/**
 * @typedef {ReturnType<typeof folded> & { selection: import('./catalog.cjs').Selection, catalog: import('./catalog.cjs').Catalog,
 *   cost: number, run: import('./turn.cjs').Run | null, forms: Map<string, () => void>, asked: Map<string, () => void>,
 *   mcp: any[], mcpLost: boolean,
 *   reloading: Promise<void> }} Session
 */

/** Fails as an ACP agent's request does: an RPC error in the server's words, a sign-in one saying so. @returns {never} */
function rpcError(/** @type {unknown} */ error) {
  if (error instanceof RpcError) throw error;
  const e = /** @type {any} */ (Object(error));
  if (e.tag === 'UnauthorizedError') throw new RpcError(-32000, `Authentication required: ${e.message}`);
  throw new RpcError(-32603, String(e.message ?? error));
}

/** What a session says it can do about earlier messages: rewind to one, and whether the files come back too. */
const rewinds = (/** @type {Session} */ s) => ({ mopilotRewind: { files: inGit(s.cwd) } });

class OpencodeAgent extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.harness
   * @param {string} o.command the opencode binary
   * @param {Record<string, string | undefined>} o.env
   * @param {string} o.cwd
   * @param {(method: string, params: any, context?: any) => any} o.onRequest
   * @param {(method: string, params: any) => void} o.onNotification
   * @param {boolean} [o.forms] the host shows questions
   * @param {(command: string, args: string[], options: object) => any} [o.spawnFn] replaces the process (tests)
   * @param {(ms: number) => Promise<void>} [o.sleep]
   * @param {string[]} [o.secrets] values in its environment that its stderr may not repeat
   */
  constructor(o) {
    super();
    this.harness = o.harness;
    this.command = o.command;
    this.native = true;
    this.onRequest = o.onRequest;
    this.onNotification = o.onNotification;
    this.forms = !!o.forms;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => clock.setTimeout(r, ms)));
    this.server = new ServeProcess({ command: o.command, env: o.env, cwd: o.cwd, secrets: o.secrets, spawnFn: o.spawnFn });
    this.stderr = this.server.stderr;
    this.server.on('stderr', (/** @type {string} */ d) => this.emit('stderr', d));
    this.server.on('exit', (info) => this.gone(info));
    /** @type {any} the host's entry for this agent once it started (AcpHost.agent) */
    this.entry = null;
    /** @type {any} */
    this.init = null;
    this.initialModels = null;
    /** @type {any} */
    this.caps = null;
    /** @type {any} */
    this.exited = null;
    /** @type {import('./client.cjs').OpencodeClient | null} */
    this.client = null;
    /** @type {{ close: () => void } | null} */
    this.feed = null;
    /** @type {Map<string, Session>} */
    this.sessions = new Map();
    /** where the server runs: the fallback location for work it lists (a session's moved folder wins) */
    this.cwd = o.cwd;
    /** the folder each listed background shell belongs to, for stopping it (shell ids are location-scoped) */
    this.shellDirs = new Map();
    /** @type {Promise<{ origin: string, authorization: string }> | null} */
    this.listening = null;
  }

  get pid() {
    return this.server.pid;
  }

  start() {
    this.startedAt = clock.now();
    this.binaryStamp = binStamp(this.command);
    this.listening = this.server.start();
    // initialize() reports a failed start
    this.listening.catch((error) => noteIgnored('start opencode serve', error));
  }

  /** Connects: the server must be 2.x, have every operation MoPilot calls, and send events. Rejects otherwise. */
  async initialize() {
    const client = createClient(await /** @type {Promise<{ origin: string, authorization: string }>} */ (this.listening));
    this.client = client;
    const info = await client.call('info.get');
    const version = String(info?.version ?? '');
    if (!(Number(/^(\d+)\./.exec(version)?.[1]) >= MIN_MAJOR)) throw new Error(`its server is version ${version || 'unknown'}`);
    const lacking = await client.missing();
    if (lacking.length) throw new Error(`its server lacks ${lacking.join(', ')}`);
    const feed = followEvents({
      client,
      onEvent: (event) => this.onEvent(event),
      onGap: () => void this.resync(),
      onLost: (error) => {
        noteIgnored("lose opencode's events", error);
        this.gone({
          code: null,
          signal: null,
          error: `opencode's server stopped sending events: ${userError(error)}`,
          stderr: this.stderr.text,
        });
        this.server.kill();
      },
    });
    this.feed = feed;
    await feed.ready;
    this.init = {
      protocolVersion: 1,
      agentInfo: { name: 'OpenCode', version },
      agentCapabilities: {},
      authMethods: [{ id: 'opencode-login', name: 'Login with opencode', description: 'Run `opencode auth login` in the terminal' }],
    };
    this.caps = {
      protocolVersion: 1,
      agent: this.init.agentInfo,
      loadSession: true,
      resume: true,
      close: true,
      list: false,
      fork: false,
      image: true,
      audio: false,
      embeddedContext: true,
      mcp: { http: true, sse: false },
      authMethods: this.init.authMethods,
    };
    return this.init;
  }

  /** The process, or its event stream, is over: whatever waits fails, once. */
  gone(/** @type {any} */ info) {
    if (this.exited) return;
    this.exited = info;
    this.feed?.close();
    const why = new Error(info.error ?? `opencode serve exited (${info.code ?? info.signal})`);
    for (const s of this.sessions.values()) {
      this.cancelForms(s);
      s.run?.reject(why);
      s.run = null;
    }
    this.emit('exit', info);
  }

  kill() {
    this.gone({ code: null, signal: null, error: `${this.harness} stopped`, stderr: this.stderr.text });
    this.server.kill();
  }

  api() {
    if (!this.client || this.exited) throw new Error(`${this.harness} is not running`);
    return this.client;
  }

  /**
   * The chat's background work: the server's running shell commands in each session's folder, and its sub-agent
   * (child) sessions still running, with saved secrets covered. A server that is gone raises, and the host says nothing changed.
   * @returns {Promise<{ shells: { id: string, command: string }[], agents: { id: string, title: string | null, depth: number }[] }>}
   */
  async backgroundTasks() {
    const api = this.api();
    /** @type {{ id: string, command: string }[]} */
    const shells = [];
    this.shellDirs.clear();
    for (const directory of new Set([...this.sessions.values()].map((s) => s.cwd))) {
      const answer = await api.call('shell.list', { directory });
      const list = Array.isArray(answer) ? answer : Array.isArray(answer?.data) ? answer.data : [];
      for (const shell of list) {
        if (typeof shell?.id !== 'string' || !shell.id) continue;
        this.shellDirs.set(shell.id, directory);
        shells.push({ id: shell.id, command: typeof shell.command === 'string' ? shell.command : '' });
      }
    }
    const agents = [...this.sessions.values()]
      .flatMap((s) => [...s.children.values()])
      .filter((c) => c.status === 'running')
      .map((c) => ({ id: c.id, title: c.title ?? null, depth: c.depth }));
    return inbound.value({ shells, agents });
  }

  /**
   * Stop one piece of background work: a running shell is removed (its process terminated) or a sub-agent's session is
   * interrupted. False for anything else, or when the server refuses.
   * @param {'shell' | 'agent'} kind @param {string} id
   */
  async stopBackgroundTask(kind, id) {
    const api = this.api();
    if (kind === 'shell') {
      await api.call('shell.remove', { path: { id }, directory: this.shellDirs.get(id) ?? this.cwd });
      return true;
    }
    if (kind !== 'agent') return false;
    const owner = [...this.sessions.values()].find((s) => s.children.has(id));
    if (!owner) return false;
    await api.call('session.interrupt', { path: { sessionID: id }, directory: owner.cwd, query: { resume: false } });
    return true;
  }

  /** @returns {Session} */
  session(/** @type {unknown} */ id) {
    const s = this.sessions.get(String(id));
    if (!s) throw new RpcError(-32602, `Unknown session: ${String(id)}`);
    return s;
  }

  update(/** @type {string} */ sessionId, /** @type {any} */ update) {
    this.onNotification('session/update', { sessionId, update });
  }

  send(/** @type {Session} */ s, /** @type {import('./translate.cjs').Output[]} */ outputs) {
    for (const out of outputs)
      if ('child' in out) this.onNotification(CHILD_METHOD, out.child);
      else this.update(s.id, out.update);
  }

  /** The chat's session an event belongs to: its own, or a sub-agent's under it. */
  ownerOf(/** @type {any} */ data) {
    const id = data?.sessionID ?? data?.form?.sessionID;
    const own = this.sessions.get(id);
    if (own) return own;
    return [...this.sessions.values()].find((s) => s.children.has(id) || s.children.has(data?.parentID) || data?.parentID === s.id) ?? null;
  }

  onEvent(/** @type {any} */ event) {
    if (RELOAD_ON.has(event.type)) {
      for (const s of this.sessions.values()) this.reload(s);
      return;
    }
    // a folder's services shut down drop the MCP servers it was given: they are given again before the next message
    if (event.type === 'location.shutdown') {
      for (const s of this.sessions.values()) if (!event.location?.directory || event.location.directory === s.cwd) s.mcpLost = true;
      return;
    }
    const s = this.ownerOf(event.data);
    if (!s) {
      // an ask of a sub-agent whose start was missed
      if (event.type === 'permission.asked' || event.type === 'form.created') void this.adoptAsk(event);
      return;
    }
    const data = event.data;
    if (event.type === 'permission.asked') return void this.ask(s, data);
    if (event.type === 'form.created') return this.question(s, data.form);
    if (event.type === 'permission.replied') return s.asked.get(data.requestID)?.();
    if (event.type === 'form.replied' || event.type === 'form.cancelled') {
      s.forms.get(data.id)?.();
      return;
    }
    if (event.type === 'session.agent.selected' && data.sessionID === s.id) {
      // the agent changed its own mode (leaving plan mode)
      if (s.selection.agent === data.agent) return;
      s.selection = { ...s.selection, agent: data.agent };
      return this.update(s.id, { sessionUpdate: 'config_option_update', configOptions: catalogs.configOptions(s.catalog, s.selection) });
    }
    // the provider failed and opencode waits to try again: the running prompt says why meanwhile
    if (event.type === 'session.retry.scheduled' && data.sessionID === s.id)
      this.emit('providerError', { sessionId: s.id, text: String(data.error?.message ?? '') });
    this.send(s, translate(s, event));
    if (data.sessionID === s.id) settleTurn(this, s, event);
  }

  async ask(/** @type {Session} */ s, /** @type {any} */ ask) {
    if (s.asked.has(ask.id)) return;
    const withdrawn = new Promise((resolve) => s.asked.set(ask.id, () => resolve(undefined)));
    await askPermission({ client: this.api(), request: this.onRequest, session: s }, ask, /** @type {Promise<void>} */ (withdrawn));
  }

  /** The chat's session a session belongs to by its parents, taking on the sub-agents between. @returns {Promise<Session | null>} */
  async adopt(/** @type {string} */ id, depth = 0) {
    const known = this.ownerOf({ sessionID: id });
    if (known || depth > 8) return known;
    const info = (await this.api().call('session.get', { path: { sessionID: id } }))?.data;
    if (!info?.parentID) return null;
    const s = await this.adopt(info.parentID, depth + 1);
    if (s) this.send(s, translate(s, { type: 'session.created', data: { sessionID: id, parentID: info.parentID, title: info.title } }));
    return s;
  }

  async adoptAsk(/** @type {any} */ event) {
    const form = event.type === 'form.created';
    try {
      const s = await this.adopt(form ? event.data.form.sessionID : event.data.sessionID);
      if (!s) return;
      if (form) this.question(s, event.data.form);
      else await this.ask(s, event.data);
    } catch (error) {
      noteIgnored("take on an opencode sub-agent's ask", error);
    }
  }

  question(/** @type {Session} */ s, /** @type {any} */ form) {
    if (s.asked.has(form.id)) return;
    s.asked.set(form.id, () => undefined);
    const asked = askForm({ client: this.api(), request: this.onRequest, session: s }, form, this.forms);
    s.forms.set(form.id, asked.cancel);
    void asked.done.finally(() => s.forms.delete(form.id));
  }

  cancelForms(/** @type {Session} */ s) {
    for (const cancel of s.forms.values()) cancel();
    s.forms.clear();
  }

  /** Events were missed: each session catches up from the server, trying again when a read fails. */
  async resync() {
    // at once, ahead of the events that follow the gap
    for (const s of this.sessions.values()) gapped(s);
    for (const s of this.sessions.values()) {
      for (let i = 0; i < RESYNC_TRIES; i++) {
        try {
          await catchUp(this, s);
          break;
        } catch (error) {
          noteIgnored("catch up on opencode's events", error);
          await this.sleep(RESYNC_WAIT_MS);
        }
      }
    }
  }

  /** The catalog changed: the session's options and commands are told again, one reading at a time. */
  reload(/** @type {Session} */ s) {
    s.reloading = s.reloading.then(async () => {
      if (this.exited) return;
      const next = await catalogs.readCatalog(this.api(), s.cwd);
      if (!next || this.sessions.get(s.id) !== s) return;
      const before = JSON.stringify([catalogs.configOptions(s.catalog, s.selection), catalogs.availableCommands(s.catalog)]);
      s.catalog = next;
      const options = catalogs.configOptions(next, s.selection);
      const commands = catalogs.availableCommands(next);
      if (JSON.stringify([options, commands]) === before) return;
      this.update(s.id, { sessionUpdate: 'config_option_update', configOptions: options });
      this.update(s.id, { sessionUpdate: 'available_commands_update', availableCommands: commands });
    });
    s.reloading = s.reloading.catch((error) => noteIgnored("read opencode's catalog again", error));
  }

  /** Gives the server this chat's MCP servers and waits until each has connected or failed, so the first prompt has them. */
  async attachMcp(/** @type {string} */ directory, /** @type {any[]} */ servers) {
    const client = this.api();
    await Promise.all(
      servers.map((s) => client.call('mcp.add', { path: { server: s.name }, directory, body: { config: catalogs.mcpConfig(s) } })),
    );
    const names = new Set(servers.map((s) => s.name));
    if (!names.size) return;
    for (let waited = 0; waited < MCP_WAIT_MS; waited += MCP_POLL_MS) {
      const listed = await client.call('mcp.list', { directory });
      const pending = (listed?.data ?? []).some((/** @type {any} */ m) => names.has(m.name) && m.status?.status === 'pending');
      if (!pending) return;
      await this.sleep(MCP_POLL_MS);
    }
  }

  /** Takes a session on: its catalog, its MCP servers, and what it already holds. */
  async attach(
    /** @type {any} */ info,
    /** @type {string} */ cwd,
    /** @type {any[]} */ mcpServers,
    /** @type {import('./catalog.cjs').Catalog | null} */ read = null,
  ) {
    const catalog = read ?? (await catalogs.loadCatalog(this.api(), cwd, this.sleep));
    /** @type {Session} */
    const s = {
      ...folded(
        info.id,
        cwd,
        mcpServers.map((m) => m.name),
      ),
      selection: { ...(info.model ? { model: info.model } : {}), ...(info.agent ? { agent: info.agent } : {}) },
      catalog,
      cost: Number(info.cost ?? 0),
      run: null,
      forms: new Map(),
      asked: new Map(),
      mcp: mcpServers,
      mcpLost: false,
      reloading: Promise.resolve(),
    };
    this.sessions.set(s.id, s);
    try {
      await this.attachMcp(cwd, mcpServers);
    } catch (error) {
      this.sessions.delete(s.id);
      throw error;
    }
    return s;
  }

  /** Told after the answer that opens a session, as an ACP agent tells them. */
  announce(/** @type {Session} */ s) {
    clock.setTimeout(() => {
      if (this.sessions.get(s.id) === s)
        this.update(s.id, { sessionUpdate: 'available_commands_update', availableCommands: catalogs.availableCommands(s.catalog) });
    }, 0);
  }

  async newSession(/** @type {any} */ params) {
    const cwd = String(params.cwd);
    // the catalog first, so a server that can't give one leaves no session
    const catalog = await catalogs.loadCatalog(this.api(), cwd, this.sleep);
    const made = await this.api().call('session.create', { body: { location: { directory: cwd } } });
    const s = await this.attach(made.data, cwd, params.mcpServers ?? [], catalog);
    this.announce(s);
    return { sessionId: s.id, configOptions: catalogs.configOptions(s.catalog, s.selection), _meta: rewinds(s) };
  }

  async reopen(/** @type {any} */ params) {
    const found = await this.api().call('session.get', { path: { sessionID: String(params.sessionId) } });
    const info = found.data;
    const s = await this.attach(info, info.location?.directory ?? String(params.cwd), params.mcpServers ?? []);
    this.announce(s);
    return { configOptions: catalogs.configOptions(s.catalog, s.selection), _meta: rewinds(s) };
  }

  async select(/** @type {Session} */ s, /** @type {string} */ id, /** @type {unknown} */ value) {
    const change = catalogs.choose(s.catalog, s.selection, id, value);
    const before = s.selection;
    // set first: the server's own echo of this change then says nothing new
    s.selection = change.selection;
    try {
      await this.api().call(change.operation, { path: { sessionID: s.id }, body: change.body });
    } catch (error) {
      s.selection = before;
      throw error;
    }
    return { configOptions: catalogs.configOptions(s.catalog, s.selection) };
  }

  /**
   * Stops the session's turn. A message still on its way is stopped once the server has it (turn.cjs); one it holds but
   * has not started is taken out of its inbox, and the turn ends here.
   */
  async interrupt(/** @type {Session} */ s) {
    const run = s.run;
    if (run) run.cancelled = true;
    this.cancelForms(s);
    if (run && !run.sent) return;
    const path = { sessionID: s.id };
    const answer = await this.api().call('session.interrupt', { path });
    if (answer?.interrupted !== false || !run || s.run !== run) return;
    if (run.inputID)
      await this.api()
        .call('inbox.cancel', { path: { ...path, inboxID: run.inputID } })
        .catch((error) => noteIgnored("take a stopped message out of opencode's inbox", error));
    // it can have started between the two
    await this.api().call('session.interrupt', { path });
    if (s.run !== run) return;
    this.send(s, abandoned(s));
    run.resolve({ stopReason: 'cancelled' });
    s.run = null;
  }

  async close(/** @type {string} */ id) {
    const s = this.sessions.get(id);
    if (!s) return {};
    if (s.run) await this.interrupt(s).catch((error) => noteIgnored('stop a closing opencode session', error));
    this.cancelForms(s);
    s.run?.resolve({ stopReason: 'cancelled' });
    this.sessions.delete(id);
    return {};
  }

  async answer(/** @type {string} */ method, /** @type {any} */ params, /** @type {any} */ o) {
    switch (method) {
      case 'session/new':
        return this.newSession(params);
      case 'session/load':
      case 'session/resume':
        return this.reopen(params);
      case 'session/prompt':
        return promptTurn(this, this.session(params.sessionId), params.prompt ?? [], o?.receipt);
      case 'session/set_config_option':
        return this.select(this.session(params.sessionId), String(params.configId), params.value);
      case 'session/set_mode':
        await this.select(this.session(params.sessionId), 'mode', params.modeId);
        return {};
      case 'mopilot/fork':
        return forkSession(this, this.session(params.sessionId), params.messageId);
      case 'mopilot/restore':
        return restoreSession(this, this.session(params.sessionId), params.messageId);
      case 'mopilot/unrestore':
        return unrestoreSession(this, this.session(params.sessionId));
      case 'authenticate':
        // its sign-in is its own terminal command: there is nothing to do here, as over ACP
        if (params?.methodId === 'opencode-login') return {};
        throw new RpcError(-32602, `opencode has no sign-in method ${String(params?.methodId)}`);
      case 'session/close':
        return this.close(String(params.sessionId));
      default:
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }

  /** The host's requests, answered as an ACP agent answers them: a failure is an RPC error in the server's words. */
  async request(/** @type {string} */ method, /** @type {any} */ params, /** @type {{ timeoutMs?: number, receipt?: any }} */ o = {}) {
    let timer;
    const answered = this.answer(method, params, o);
    const limit = o.timeoutMs
      ? new Promise((_, reject) => {
          timer = clock.setTimeout(() => reject(new Error(`${method} timed out`)), o.timeoutMs);
        })
      : null;
    const first = o.timeoutMs ? Promise.race([answered, /** @type {Promise<never>} */ (limit)]) : answered;
    return first.catch(rpcError).finally(() => clock.clearTimeout(timer));
  }

  notify(/** @type {string} */ method, /** @type {any} */ params) {
    if (method !== 'session/cancel') return;
    const s = this.sessions.get(String(params?.sessionId));
    if (s) void this.interrupt(s).catch((error) => noteIgnored('stop an opencode turn', error));
  }
}

module.exports = { OpencodeAgent, MCP_WAIT_MS, MIN_MAJOR };
