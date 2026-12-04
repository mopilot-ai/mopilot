// Terminal chats (docs/terminal-chats.md): each terminal segment's agent CLI runs in a pty main owns, so it outlives the
// window that opened it and every window shows the same one. Its output is kept (capped) in memory and on disk, its
// hooks' events say working, waiting or done, and its end is said like a finished turn. After a restart a terminal is
// shown from its saved scrollback and starts again only when the user asks: nothing re-runs by itself.
const { clock } = require('../../platform/ports/clock.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { userError } = require('../../../shared/userError.mjs');
const { capScrollback } = require('./store.cjs');
const { EVENTS_ENV, hookArgs, readEvents } = require('./hooks.cjs');
const { printedSession } = require('./sessions.cjs');
const { viewOf, exitBody } = require('./view.cjs');
const {
  hookStatus,
  launchFor,
  machineLaunch,
  parseTerminalKey,
  terminalPreset,
  userAgents,
} = require('../../../shared/terminalAgents.mjs');

/** How often a running terminal's events file is read for its hooks' news. */
const EVENTS_POLL_MS = 500;
/** How long output waits before the scrollback is saved: a busy agent writes the file once a second at most. */
const SAVE_DELAY_MS = 1000;
/** A resume that ends within this, with an error, found nothing to resume: the terminal starts fresh instead. */
const RESUME_FAIL_MS = 15000;
/** Clears a terminal's screen and its scrollback (a window's replay ends clear, whatever came before). */
const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';
/** What a terminal view sends back by itself (platform/pty.cjs QUERY_REPLY): its answers to the program's queries. */
// eslint-disable-next-line no-control-regex
const QUERY_REPLY = /^\x1b(?:\[[0-9;?>]*[Rc]|\[[IO]|[\]P][^]*)$/;
/** Two views' answers to one query arrive within this of each other. */
const REPLY_MS = 250;

/**
 * @typedef {import('./view.cjs').TerminalView} TerminalView
 * @typedef {import('./view.cjs').Live} Live
 * @typedef {import('./store.cjs').TerminalRecord} TerminalRecord
 */

class TerminalChats {
  /**
   * @param {{
   *   store: InstanceType<typeof import('./store.cjs').TerminalStore>,
   *   pty: { spawn: (id: string, opts: object, handlers: object) => unknown, write: (id: string, d: string) => void,
   *     resize: (id: string, cols: number, rows: number) => void, kill: (id: string) => boolean },
   *   scripts: () => { sh: string, ps1: string },
   *   users: () => unknown,
   *   shell: () => string,
   *   broadcast: (channel: string, payload: unknown) => void,
   *   notify?: (kind: string, chatId: string, opts: object) => void,
   *   viewing?: (chatId: string) => boolean,
   *   markUnread?: (chatId: string) => void,
   *   env?: (agent: string) => Record<string, string>,
   *   resumable?: (agent: string, session: string) => boolean,
   *   platform?: string,
   *   now?: () => number,
   *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout, setInterval: typeof setInterval, clearInterval: typeof clearInterval },
   *   defer?: (fn: () => void) => void,
   * }} o
   */
  constructor(o) {
    this.o = { platform: process.platform, now: () => clock.now(), timers: globalThis, defer: setImmediate, ...o };
    /** @type {Map<string, Live>} */
    this.live = new Map();
    this.closed = false;
  }

  /** The terminal under `key`, from memory or its saved record; null for none. @param {string} key @returns {Live | null} */
  entry(key) {
    const known = this.live.get(key);
    if (known) return known;
    const rec = this.o.store.read(key);
    if (!rec) return null;
    /** @type {Live} */
    const t = {
      rec,
      output: '',
      end: 0,
      loaded: false,
      process: 'idle',
      exitCode: rec.lastExit?.code ?? null,
      status: null,
      message: null,
      eventsAt: 0,
      outbox: '',
      poll: null,
      save: null,
      generation: 0,
      resumable: false,
      resuming: 0,
      runAt: 0,
    };
    this.refreshResumable(t);
    this.live.set(key, t);
    return t;
  }

  /** Every terminal saved, as windows see it. @returns {TerminalView[]} */
  list() {
    return this.o.store.list().map((rec) => viewOf(/** @type {Live} */ (this.entry(rec.key))));
  }

  /** @param {string} key */
  view(key) {
    const t = this.entry(key);
    return t ? viewOf(t) : null;
  }

  /** The folder a terminal runs in, or null for one not known. @param {string} key */
  cwdOf(key) {
    return this.entry(key)?.rec.cwd ?? null;
  }

  /** @param {Live} t */
  publish(t) {
    this.o.broadcast('terminalChats:state', viewOf(t));
  }

  /**
   * Make a terminal for a new segment: what it runs is fixed now (a later edit of the preset or command doesn't change
   * it). `resumeId` reopens one of the agent's own sessions (a structured chat's, docs/terminal-chats.md). Throws a
   * sentence when the agent is not one MoPilot knows or the record can't be saved; makes nothing then.
   * `machine`: the agent runs on that machine over ssh, in its folder there, while the terminal stays here (machineLaunch).
   * @param {string} key @param {{ chatId?: string, cwd: string, title?: string | null, resumeId?: string | null, machine?: { name: string, target: string, folder: string } | null }} opts
   * @returns {TerminalView}
   */
  create(key, opts) {
    const parsed = parseTerminalKey(key);
    if (!parsed) throw new Error('That is not a terminal chat.');
    if (this.entry(key)) throw new Error('That terminal chat already exists.');
    const here = launchFor(parsed.agent, userAgents(this.o.users()), opts.machine ? null : (opts.resumeId ?? null));
    if (!here) throw new Error('That terminal agent is no longer set up. Add it again in Settings.');
    const launch = opts.machine ? machineLaunch(here, opts.machine) : here;
    if (typeof opts.cwd !== 'string' || !opts.cwd) throw new Error('A terminal chat needs a folder.');
    const now = this.o.now();
    /** @type {TerminalRecord} */
    const rec = {
      key,
      chatId: opts.chatId ?? key,
      launch,
      cwd: opts.cwd,
      title: opts.title ?? null,
      session: opts.machine ? null : (opts.resumeId ?? null),
      createdAt: now,
      updatedAt: now,
      lastExit: null,
    };
    this.o.store.write(rec);
    const t = /** @type {Live} */ (this.entry(key));
    t.loaded = true;
    this.publish(t);
    return viewOf(t);
  }

  /** The kept output, read from disk the first time it is asked for. @param {Live} t */
  load(t) {
    if (t.loaded) return;
    t.loaded = true;
    t.output = this.o.store.readScrollback(t.rec.key);
    t.end = t.output.length;
  }

  /**
   * What a start runs: the launch, or with `resumeId` the preset reopening that session of its own (built at each start
   * from the session the hooks named last, never saved over the launch).
   * @param {Live} t @param {string | null} resumeId @returns {{ file: string, args: string[], resumed?: boolean }}
   */
  program(t, resumeId) {
    const { launch } = t.rec;
    const preset = resumeId && !launch.resumes ? terminalPreset(launch.agent) : null;
    if (preset?.resume) {
      const argv = [preset.bin, ...preset.args, ...preset.resume, /** @type {string} */ (resumeId)];
      return {
        file: argv[0],
        args: [...argv.slice(1), ...hookArgs(launch.hooks, this.o.scripts(), this.o.platform)],
        resumed: true,
      };
    }
    if (launch.argv)
      return { file: launch.argv[0], args: [...launch.argv.slice(1), ...hookArgs(launch.hooks, this.o.scripts(), this.o.platform)] };
    // a user command runs as typed, through the login shell (its PATH, aliases and quoting)
    const shell = this.o.shell();
    return this.o.platform === 'win32'
      ? { file: shell, args: ['-NoLogo', '-Command', /** @type {string} */ (launch.command)] }
      : { file: shell, args: ['-lc', /** @type {string} */ (launch.command)] };
  }

  /**
   * Start the terminal's agent (the user asked: a new chat, or Start again on one that ended). One already running is
   * joined, never started twice. Returns its view, or `{ error }` with a sentence when it could not start.
   * @param {string} key @param {{ cols?: number, rows?: number, resume?: boolean }} [size] `resume`: reopen the agent's
   *   own session the hooks named (Start again on a Claude Code or Codex terminal), when there is one
   * @returns {{ ok: true, view: TerminalView } | { ok: false, error: string }}
   */
  start(key, size = {}) {
    if (this.closed) return { ok: false, error: 'MoPilot is closing.' };
    const t = this.entry(key);
    if (!t) return { ok: false, error: 'That terminal chat is gone.' };
    if (t.process === 'running') return { ok: true, view: viewOf(t) };
    this.load(t);
    const { file, args, resumed } = this.program(t, size.resume ? t.rec.session : null);
    t.size = {
      cols: size.cols ?? t.size?.cols,
      rows: size.rows ?? t.size?.rows,
    };
    t.runAt = t.end;
    t.resuming = resumed ? this.o.now() : 0;
    try {
      this.o.store.resetEvents(key);
    } catch (error) {
      // the agent still runs; its status just won't be heard
      noteIgnored("start a terminal chat's events file", error);
    }
    const generation = ++t.generation;
    t.eventsAt = 0;
    t.status = null;
    t.message = null;
    t.exitCode = null;
    try {
      this.o.pty.spawn(
        this.ptyId(key),
        {
          command: [file, ...args],
          cwd: t.rec.cwd,
          cols: size.cols,
          rows: size.rows,
          env: { ...this.accountEnv(t.rec.launch.agent), [EVENTS_ENV]: this.o.store.eventsFile(key), MOPILOT_CHAT_ID: t.rec.chatId },
        },
        {
          onData: (/** @type {string} */ d) => generation === t.generation && this.output(t, d),
          onExit: (/** @type {{ exitCode: number, killed: boolean }} */ e) => generation === t.generation && this.exited(t, e.exitCode),
        },
      );
    } catch (error) {
      noteIgnored('start a terminal chat', error);
      return { ok: false, error: `${t.rec.launch.label} couldn't start: ${userError(error)}` };
    }
    t.process = 'running';
    t.rec = { ...t.rec, updatedAt: this.o.now() };
    this.saveRecord(t);
    if (t.rec.launch.hooks) t.poll = this.o.timers.setInterval(() => this.readHooks(t), EVENTS_POLL_MS);
    this.publish(t);
    return { ok: true, view: viewOf(t) };
  }

  /**
   * The account the agent runs on, as a normal chat on that harness would (`o.env`: the config folder or credentials the
   * user picked in MoPilot). A failure starts the agent on its own login rather than not at all.
   * @param {string} agent @returns {Record<string, string>}
   */
  accountEnv(agent) {
    try {
      return this.o.env?.(agent) ?? {};
    } catch (error) {
      noteIgnored("read a terminal agent's account", error);
      return {};
    }
  }

  /** @param {string} key */
  ptyId(key) {
    return `terminal-chat:${key}`;
  }

  /** @param {Live} t @param {string} d */
  output(t, d) {
    // what the cap cuts off the front is gone from a later window's replay too; `end` still counts it
    t.output = capScrollback(t.output + d);
    t.end += d.length;
    // joined per tick: an agent redrawing its screen prints many small chunks, and each broadcast goes to every window
    const first = !t.outbox;
    t.outbox += d;
    if (first) this.o.defer(() => this.flush(t));
    if (!t.save) t.save = this.o.timers.setTimeout(() => this.saveScrollback(t), SAVE_DELAY_MS);
  }

  /** What output gathered since the last tick goes to every window, with the end it reaches. @param {Live} t */
  flush(t) {
    const data = t.outbox;
    t.outbox = '';
    // the whole of `end` is in what was gathered: nothing came after it in this tick
    if (data && this.live.get(t.rec.key) === t) this.o.broadcast('terminalChats:data', { key: t.rec.key, data, end: t.end });
  }

  /** @param {Live} t */
  saveScrollback(t) {
    t.save = null;
    void this.o.store.writeScrollback(t.rec.key, t.output, () => this.live.get(t.rec.key) === t);
  }

  /** @param {Live} t */
  saveRecord(t) {
    try {
      this.o.store.write(t.rec);
    } catch (error) {
      // the terminal runs on; the record on disk keeps what it had (its next save tries again)
      noteIgnored('save a terminal chat record', error);
    }
  }

  /** The agent's process ended: said like a finished turn, and the chat reads unread when no window shows it. @param {Live} t @param {number} code */
  exited(t, code) {
    // what it printed last goes out before it is said to have ended
    this.flush(t);
    this.readHooks(t);
    if (t.poll) this.o.timers.clearInterval(t.poll);
    t.poll = null;
    if (t.save) this.o.timers.clearTimeout(t.save);
    t.save = null;
    t.process = 'exited';
    // a resume that fails at once found no conversation: the terminal starts a new one, with nothing of the failure left on screen
    const failedResume = t.resuming > 0 && code !== 0 && this.o.now() - t.resuming < RESUME_FAIL_MS && !this.closed;
    t.resuming = 0;
    if (failedResume) return this.startFresh(t);
    t.exitCode = Number.isInteger(code) ? code : null;
    t.status = null;
    const now = this.o.now();
    // the conversation the agent really had is the one it printed on the way out; a session the hooks named at start is
    // not one until its first turn. Only what this run printed counts: an earlier run's line is not this run's conversation
    const preset = terminalPreset(t.rec.launch.agent);
    const ran = t.end - t.runAt;
    const printed = preset?.resume && ran > 0 ? printedSession(t.output.slice(-ran), preset.bin, preset.resume) : null;
    t.rec = { ...t.rec, ...(printed ? { session: printed } : {}), updatedAt: now, lastExit: { code: t.exitCode, at: now } };
    this.refreshResumable(t);
    this.saveRecord(t);
    void this.o.store.writeScrollback(t.rec.key, t.output, () => this.live.get(t.rec.key) === t);
    this.publish(t);
    if (!this.closed) this.finished(t, exitBody(t), !!t.exitCode);
  }

  /** Start again as a new conversation, after a resume found none. @param {Live} t */
  startFresh(t) {
    t.rec = { ...t.rec, session: null };
    t.resumable = false;
    this.output(t, CLEAR_SCREEN);
    this.start(t.rec.key, t.size);
  }

  /** Whether the session the terminal names is one its agent still has, asked when the agent is not running. @param {Live} t */
  refreshResumable(t) {
    const id = t.rec.session;
    try {
      t.resumable = !!id && (this.o.resumable ? this.o.resumable(t.rec.launch.agent, id) : !!t.rec.launch.hooks);
    } catch (error) {
      noteIgnored("look for a terminal agent's conversation", error);
      t.resumable = false;
    }
  }

  /** Unread and the turn notification, for a chat no window shows. @param {Live} t @param {string} body @param {boolean} [failed] */
  finished(t, body, failed = false) {
    const chatId = t.rec.chatId;
    const viewing = !!this.o.viewing?.(chatId);
    if (!viewing) this.o.markUnread?.(chatId);
    this.o.notify?.('turn', chatId, { title: t.rec.title || t.rec.launch.label, body, viewing, ...(failed && { failed }) });
  }

  /** Read what the hooks appended since the last read, and apply each event. @param {Live} t */
  readHooks(t) {
    if (!t.rec.launch.hooks) return;
    const read = this.o.store.readEventsFrom(t.rec.key, t.eventsAt);
    t.eventsAt = read.end;
    if (!read.text) return;
    for (const e of readEvents(read.text)) this.applyEvent(t, hookStatus(e));
  }

  /** @param {Live} t @param {ReturnType<typeof hookStatus>} said */
  applyEvent(t, said) {
    if (!said) return;
    const named = !!said.session && said.session !== t.rec.session;
    if (named) {
      t.rec = { ...t.rec, session: said.session };
      this.saveRecord(t);
    }
    const was = t.status;
    if (said.status) {
      t.status = said.status;
      t.message = said.message;
    }
    // a finished turn is said each time (Codex says only that, turn after turn); otherwise an event that changes
    // neither the status nor the session (a tool after a tool) publishes nothing
    const done = said.status === 'done';
    if (t.status === was && !named && !done) return;
    this.publish(t);
    if (done) this.finished(t, said.message || `${t.rec.launch.label} finished`);
    else if (t.status !== was && t.status === 'waiting')
      this.o.notify?.('approval', t.rec.chatId, {
        title: t.rec.title || t.rec.launch.label,
        body: said.message || `${t.rec.launch.label} is waiting for you`,
        viewing: !!this.o.viewing?.(t.rec.chatId),
      });
  }

  /**
   * A view onto a terminal: its kept output and how much output it had in all (`end`); data events carry the end after
   * each chunk, so a window takes each byte once. Null for none.
   * @param {string} key
   */
  attach(key) {
    const t = this.entry(key);
    if (!t) return null;
    this.load(t);
    return { view: viewOf(t), output: t.output, end: t.end };
  }

  /**
   * What a view types. Each view of a terminal answers its queries (cursor position, device attributes) itself, so the
   * same answer from a second view within REPLY_MS is dropped: the agent would read it as typed input. Enter after a
   * finished turn means the agent is no longer known to be done (Codex says only when a turn ends).
   * @param {string} key @param {string} data
   */
  write(key, data) {
    const t = this.live.get(key);
    if (t?.process !== 'running') return;
    const d = String(data);
    if (QUERY_REPLY.test(d)) {
      const now = this.o.now();
      if (t.reply?.data === d && now - t.reply.at < REPLY_MS) return;
      t.reply = { data: d, at: now };
    } else if (t.status === 'done' && d.includes('\r')) {
      t.status = null;
      this.publish(t);
    }
    this.o.pty.write(this.ptyId(key), d);
  }

  /** @param {string} key @param {number} cols @param {number} rows */
  resize(key, cols, rows) {
    const t = this.live.get(key);
    if (t?.process !== 'running') return;
    t.size = { cols, rows };
    this.o.pty.resize(this.ptyId(key), cols, rows);
  }

  /** Stop the agent's process (the chat's Stop, archive, or delete); its exit is said as usual. @param {string} key */
  stop(key) {
    const t = this.live.get(key);
    return t?.process === 'running' ? this.o.pty.kill(this.ptyId(key)) : false;
  }

  /** @param {string} key @param {string} title */
  rename(key, title) {
    const t = this.entry(key);
    if (!t) return false;
    t.rec = { ...t.rec, title: String(title).trim() || null, updatedAt: this.o.now() };
    this.saveRecord(t);
    this.publish(t);
    return true;
  }

  /** Forget a terminal for good (its chat was deleted): its process ends and its folder goes. @param {string} key */
  remove(key) {
    const t = this.live.get(key);
    if (t) {
      t.generation++;
      if (t.poll) this.o.timers.clearInterval(t.poll);
      if (t.save) this.o.timers.clearTimeout(t.save);
      if (t.process === 'running') this.o.pty.kill(this.ptyId(key));
      this.live.delete(key);
    }
    this.o.store.remove(key);
  }

  /** The app is quitting: every agent's process ends, its scrollback saved, and none is said as finished. */
  closeAll() {
    this.closed = true;
    for (const t of this.live.values()) {
      if (t.poll) this.o.timers.clearInterval(t.poll);
      if (t.save) this.o.timers.clearTimeout(t.save);
      t.poll = t.save = null;
      if (t.process !== 'running') continue;
      // saved now: the exit node-pty reports later may come after the app is gone
      this.o.store.writeScrollbackSync(t.rec.key, t.output);
      const now = this.o.now();
      t.rec = { ...t.rec, updatedAt: now, lastExit: { code: null, at: now } };
      this.saveRecord(t);
      this.o.pty.kill(this.ptyId(t.rec.key));
    }
  }
}

/**
 * The folder of a terminal segment as main's terminals keep it, for code that reads a chat's folder (session/chatProject.cjs):
 * null for one not known, or before the terminals are up.
 * @param {{ terminalChats?: { cwdOf: (key: string) => string | null } } & Record<string, any>} live
 */
const terminalCwdReader = (live) => (/** @type {string} */ key) => live.terminalChats?.cwdOf(key) ?? null;

module.exports = { TerminalChats, EVENTS_POLL_MS, SAVE_DELAY_MS, terminalCwdReader };
