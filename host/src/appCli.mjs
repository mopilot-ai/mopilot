// The `mopilot` command: drives a running MoPilot app from a script or another agent, over the app's private command line endpoint (electron/cli/server.cjs).
//
// It needs only Node (22 or later) and its own folder: Settings → General → Command line tool copies this file,
// host/bin/mopilot.mjs and shared/edition.json out of the app (electron/cli/install.cjs). The app decides what each command may do
// (electron/cli/policy.cjs); this side turns argv into one request, sends it after the token, and prints the answer.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PROTOCOL = 1;
/** The app's data folder name: this edition's desktop.profile, from the shared/edition.json copied beside this file. */
export const PROFILE = JSON.parse(fs.readFileSync(new URL('../../shared/edition.json', import.meta.url), 'utf8')).desktop.profile;
/** Exit codes a script can tell apart. */
export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2, notRunning: 3, refused: 4 });

/** @typedef {'string' | 'int' | 'bool'} Kind */
/**
 * @typedef {{ command: string, summary: string, positional?: string[], rest?: string, options?: Record<string, Kind>, chat?: true }} Spec
 * `positional`: arguments taken in order; `rest`: the remaining words, joined (`-` reads stdin); `chat`: a tool command,
 * which runs for the chat `--chat` names (MOPILOT_CHAT by default)
 */
/** @type {Record<string, Spec>} */
export const SPECS = {
  'chat new': {
    command: 'chat.new',
    summary: 'mopilot chat new --harness <codex|claude|acp:id> [--project <id>] [--model m] [--effort e] [--worktree] <message>',
    rest: 'text',
    options: { harness: 'string', project: 'string', model: 'string', effort: 'string', worktree: 'bool' },
  },
  'chat list': {
    command: 'chat.list',
    summary: 'mopilot chat list [--limit n] [--offset n] [--archived]',
    options: { limit: 'int', offset: 'int', archived: 'bool' },
  },
  'chat send': {
    command: 'chat.send',
    summary: 'mopilot chat send <chat> [--model m] [--effort e] <message>',
    positional: ['chat'],
    rest: 'text',
    options: { model: 'string', effort: 'string' },
  },
  'chat stop': { command: 'chat.stop', summary: 'mopilot chat stop <chat>', positional: ['chat'] },
  'chat archive': {
    command: 'chat.archive',
    summary: 'mopilot chat archive <chat> [--restore]',
    positional: ['chat'],
    options: { restore: 'bool' },
  },
  'session list': { command: 'session.list', summary: 'mopilot session list --chat <chat>', chat: true },
  'worktree list': {
    command: 'worktree.list',
    summary: 'mopilot worktree list --chat <chat> [--refresh]',
    chat: true,
    options: { refresh: 'bool' },
  },
  'worktree clean': {
    command: 'worktree.clean',
    summary: 'mopilot worktree clean --chat <chat> [--older-than-days n] [--include-uncommitted]',
    chat: true,
    options: { 'older-than-days': 'int', 'include-uncommitted': 'bool' },
  },
  'terminal run': {
    command: 'terminal.run',
    summary: 'mopilot terminal run --chat <chat> [--tab id] [--cwd dir] <command line>',
    chat: true,
    rest: 'command',
    options: { tab: 'string', cwd: 'string' },
  },
  'terminal read': {
    command: 'terminal.read',
    summary: 'mopilot terminal read --chat <chat> [--tab id] [--lines n] [--wait ms]',
    chat: true,
    options: { tab: 'string', lines: 'int', wait: 'int' },
  },
  'pr monitor': {
    command: 'pr.monitor',
    summary: 'mopilot pr monitor --chat <chat> [--url <pr url> [--auto-fix] [--address-comments]]',
    chat: true,
    options: { url: 'string', 'auto-fix': 'bool', 'address-comments': 'bool' },
  },
  open: { command: 'open', summary: 'mopilot open <chat>', positional: ['chat'] },
};

const GLOBAL = { json: 'bool', timeout: 'int', help: 'bool' };

export const HELP = [
  'mopilot: drive the running MoPilot app.',
  '',
  ...Object.values(SPECS).map((s) => `  ${s.summary}`),
  '',
  'Every command takes --json (one JSON object on stdout) and --timeout <seconds>.',
  'Commands that run for a chat take --chat <id> (or MOPILOT_CHAT); `mopilot chat list` shows the ids.',
  'Exit codes: 0 done, 1 the command failed, 2 usage, 3 MoPilot is not running, 4 refused.',
  '',
].join('\n');

class UsageError extends Error {}

/**
 * The request argv stands for, or `{ help }`.
 * @param {string[]} argv the words after `mopilot` @param {NodeJS.ProcessEnv} [env]
 * @returns {{ help: true } | { help?: false, command: string, args: Record<string, unknown>, json: boolean, timeout: number | null, stdin: string | null }}
 */
export function parseArgs(argv, env = {}) {
  const words = [...argv];
  if (!words.length || ['help', '--help', '-h'].includes(words[0])) return { help: true };
  const key = words[0] === 'open' ? 'open' : `${words[0]} ${words[1] ?? ''}`.trim();
  const spec = SPECS[key];
  if (!spec) throw new UsageError(`Unknown command: mopilot ${key}. Run \`mopilot help\`.`);
  const kinds = { ...GLOBAL, ...(spec.options ?? {}), ...(spec.chat ? { chat: /** @type {Kind} */ ('string') } : {}) };
  /** @type {Record<string, unknown>} */
  const opts = {};
  /** @type {string[]} */
  const free = [];
  const rest = words.slice(key.split(' ').length);
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i];
    if (w === '--') {
      free.push(...rest.slice(i + 1));
      break;
    }
    if (!w.startsWith('--')) {
      free.push(w);
      continue;
    }
    const eq = w.indexOf('=');
    const name = w.slice(2, eq === -1 ? undefined : eq);
    const kind = /** @type {Record<string, Kind>} */ (kinds)[name];
    if (!kind) throw new UsageError(`${spec.summary}\n--${name} is not an option of this command.`);
    if (kind === 'bool') {
      if (eq !== -1) throw new UsageError(`--${name} takes no value.`);
      opts[name] = true;
      continue;
    }
    const value = eq === -1 ? rest[++i] : w.slice(eq + 1);
    if (value === undefined) throw new UsageError(`--${name} needs a value.`);
    if (kind === 'int') {
      if (!/^\d+$/.test(value)) throw new UsageError(`--${name} must be a whole number.`);
      opts[name] = Number(value);
    } else opts[name] = value;
  }
  const { json = false, timeout = null, help = false, ...args } = opts;
  if (help) return { help: true };
  for (const p of spec.positional ?? []) {
    const v = free.shift();
    if (v === undefined) throw new UsageError(spec.summary);
    args[p] = v;
  }
  /** @type {string | null} */
  let stdin = null;
  if (spec.rest) {
    if (!free.length) throw new UsageError(spec.summary);
    if (free.length === 1 && free[0] === '-') stdin = spec.rest;
    else args[spec.rest] = free.join(' ');
  } else if (free.length) throw new UsageError(`${spec.summary}\nUnexpected: ${free.join(' ')}`);
  if (spec.chat && args.chat === undefined && env.MOPILOT_CHAT) args.chat = env.MOPILOT_CHAT;
  if (spec.chat && args.chat === undefined) throw new UsageError(`${spec.summary}\nName the chat with --chat <id> or MOPILOT_CHAT.`);
  return { command: spec.command, args, json: json === true, timeout: /** @type {number | null} */ (timeout), stdin };
}

/** The endpoint file of this user's app: MOPILOT_CLI_ENDPOINT (the installed launcher sets it), else the app's data folder. */
export function endpointFile(/** @type {NodeJS.ProcessEnv} */ env, platform = process.platform, home = os.homedir()) {
  if (env.MOPILOT_CLI_ENDPOINT) return env.MOPILOT_CLI_ENDPOINT;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const userData =
    env.MOPILOT_USER_DATA ||
    (platform === 'darwin'
      ? p.join(home, 'Library', 'Application Support', PROFILE)
      : platform === 'win32'
        ? p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), PROFILE)
        : p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), PROFILE));
  return p.join(userData, 'cli', 'endpoint.json');
}

/** A failure with the exit code it ends the command with. */
export class CliFailure extends Error {
  /** @param {number} exit @param {string} code @param {string} message */
  constructor(exit, code, message) {
    super(message);
    this.exit = exit;
    this.code = code;
  }
}

const NOT_RUNNING = 'MoPilot is not running, or its command line is off. Open MoPilot and try again.';

/**
 * The app's address and token, from its endpoint file; NOT_RUNNING when there is none or the app that wrote it is gone.
 * @param {string} file @param {{ readFile?: (f: string) => string, alive?: (pid: number) => boolean }} [o]
 */
export function readEndpoint(file, { readFile = (f) => fs.readFileSync(f, 'utf8'), alive = pidAlive } = {}) {
  /** @type {any} */
  let e;
  try {
    e = JSON.parse(readFile(file));
  } catch {
    throw new CliFailure(EXIT.notRunning, 'not_running', NOT_RUNNING);
  }
  if (!e || typeof e.address !== 'string' || typeof e.token !== 'string') throw new CliFailure(EXIT.notRunning, 'not_running', NOT_RUNNING);
  if (Number.isInteger(e.pid) && !alive(e.pid)) throw new CliFailure(EXIT.notRunning, 'not_running', NOT_RUNNING);
  return { address: /** @type {string} */ (e.address), token: /** @type {string} */ (e.token) };
}

/** Whether process `pid` is running (one that exists but isn't ours to signal is running). */
export function pidAlive(/** @type {number} */ pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM';
  }
}

/**
 * Sends one command to the app and resolves with its result; rejects with a CliFailure.
 * @param {{ address: string, token: string }} endpoint @param {string} command @param {Record<string, unknown>} args
 * @param {{ connect?: typeof net.connect, timeoutMs?: number | null }} [o]
 */
export function request(endpoint, command, args, { connect = net.connect, timeoutMs = null } = {}) {
  return new Promise((resolve, reject) => {
    const socket = connect(endpoint.address);
    // a character split across two reads is joined, never replaced
    socket.setEncoding?.('utf8');
    let buffered = '';
    let welcomed = false;
    let done = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    const finish = (/** @type {() => void} */ settle) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      socket.destroy();
      settle();
    };
    const fail = (/** @type {number} */ exit, /** @type {string} */ code, /** @type {string} */ message) =>
      finish(() => reject(new CliFailure(exit, code, message)));
    if (timeoutMs) timer = setTimeout(() => fail(EXIT.failed, 'timeout', 'MoPilot did not answer in time.'), timeoutMs);
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ type: 'hello', token: endpoint.token, version: PROTOCOL })}\n`);
    });
    socket.on('error', (/** @type {NodeJS.ErrnoException} */ error) =>
      ['ENOENT', 'ECONNREFUSED', 'EPIPE'].includes(String(error.code))
        ? fail(EXIT.notRunning, 'not_running', NOT_RUNNING)
        : fail(EXIT.failed, 'failed', error.message),
    );
    socket.on('close', () => fail(EXIT.failed, 'closed', 'MoPilot closed the connection before it answered.'));
    socket.on('data', (/** @type {string | Buffer} */ chunk) => {
      buffered += String(chunk);
      for (let i = buffered.indexOf('\n'); i !== -1; i = buffered.indexOf('\n')) {
        const line = buffered.slice(0, i);
        buffered = buffered.slice(i + 1);
        /** @type {any} */
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          return fail(EXIT.failed, 'bad_reply', 'MoPilot sent an answer this command could not read.');
        }
        if (m.type === 'error') {
          const refused = m.error?.code === 'unauthorized' || m.error?.code === 'version';
          return fail(refused ? EXIT.refused : EXIT.failed, String(m.error?.code ?? 'failed'), String(m.error?.message ?? 'Refused.'));
        }
        if (!welcomed) {
          if (m.type !== 'welcome') return fail(EXIT.failed, 'bad_reply', 'MoPilot sent an answer this command could not read.');
          welcomed = true;
          socket.write(`${JSON.stringify({ id: 1, command, args })}\n`);
          continue;
        }
        if (m.ok) return finish(() => resolve(m.result));
        return fail(EXIT.failed, String(m.error?.code ?? 'failed'), String(m.error?.message ?? 'The command failed.'));
      }
    });
  });
}

/** A result as a person reads it: a chat list as rows, text as text, anything else as indented JSON. */
export function humanText(/** @type {string} */ command, /** @type {any} */ result) {
  if (command === 'chat.list' && Array.isArray(result?.chats)) {
    const rows = result.chats.map((/** @type {any} */ c) => `${c.id}\t${c.state ?? ''}\t${c.title ?? ''}`);
    return [...rows, ...(result.more ? ['(more: use --offset)'] : [])].join('\n');
  }
  if (typeof result === 'string') return result;
  return JSON.stringify(result, null, 2);
}

/** All of stdin as text. */
async function readAll(/** @type {NodeJS.ReadableStream} */ stream) {
  let s = '';
  for await (const chunk of stream) s += chunk;
  return s;
}

/**
 * Runs `mopilot <argv>`; resolves with the exit code.
 * @param {{ argv: string[], env: NodeJS.ProcessEnv, stdout: { write: (s: string) => unknown }, stderr: { write: (s: string) => unknown },
 *           stdin?: NodeJS.ReadableStream, send?: typeof request, endpoint?: typeof readEndpoint }} o
 */
export async function main({ argv, env, stdout, stderr, stdin = process.stdin, send = request, endpoint = readEndpoint }) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs(argv, env);
  } catch (error) {
    stderr.write(`${/** @type {Error} */ (error).message}\n`);
    return EXIT.usage;
  }
  if (parsed.help) {
    stdout.write(HELP);
    return EXIT.ok;
  }
  const { command, args, json, timeout } = parsed;
  try {
    if (parsed.stdin) args[parsed.stdin] = (await readAll(stdin)).replace(/\n$/, '');
    const result = await send(endpoint(endpointFile(env)), command, args, { timeoutMs: timeout ? timeout * 1000 : null });
    stdout.write(`${json ? JSON.stringify({ ok: true, result }) : humanText(command, result)}\n`);
    return EXIT.ok;
  } catch (error) {
    const f =
      error instanceof CliFailure ? error : new CliFailure(EXIT.failed, 'failed', String(/** @type {any} */ (error)?.message ?? error));
    if (json) stdout.write(`${JSON.stringify({ ok: false, error: { code: f.code, message: f.message } })}\n`);
    else stderr.write(`mopilot: ${f.message}\n`);
    return f.exit;
  }
}
