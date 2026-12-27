// What the system says about processes and listening ports (the Rust core's table, lsof, /proc), and which of them is a server a person wants to see.
import path from 'node:path';

/** How long one look may take before it is given up. */
export const LOOK_TIMEOUT_MS = 2000;

/** @typedef {{ pid: number, ppid: number, pgid: number, start: string, command: string }} Proc */

/**
 * The processes by pid, from the core's identities ([pid, ppid, pgid, birth]) and command lines ([pid, ppid, command,
 * executable]); `start` is the kernel's birth, which with the pid makes a process the same one.
 * @param {[number, number, number, string][]} identities @param {[number, number, string, string][]} commands
 */
export function procTable(identities, commands) {
  const lines = new Map(commands.map((row) => [row[0], row[2]]));
  return new Map(identities.map(([pid, ppid, pgid, start]) => [pid, { pid, ppid, pgid, start, command: lines.get(pid) ?? '' }]));
}

/** `lsof -Fpn` output: the values of each process's `n` lines. @param {string} text */
export function parseLsof(text) {
  /** @type {Map<number, string[]>} */
  const out = new Map();
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') out.set(pid, [...(out.get(pid) ?? []), line.slice(1)]);
  }
  return out;
}

/** The port at the end of an lsof address (`*:5173`, `[::1]:5173`). @param {string} name */
const portIn = (name) => Number(/:(\d+)$/.exec(name)?.[1] ?? 0);

/** The listening sockets of /proc/net/tcp and tcp6: port by socket inode. @param {string} text */
export function parseProcNet(text) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    // state 0A is LISTEN
    if (cols[3] === '0A') out.set(cols[9], parseInt(cols[1].split(':')[1], 16));
  }
  return out;
}

/**
 * The system reads one look needs. `identities` and `commands` are the core's process rows, `started` when a pid started
 * (ms, or null); `run` is execFile as a Promise of its stdout; `files` is node:fs/promises.
 * Windows has no cheap way to ask, so there it finds nothing.
 * @param {{ isFile?: (file: string) => boolean, platform: string, identities: () => Promise<any[]>, commands: () => Promise<any[]>, started: (pid: number) => Promise<number | null>, run: (file: string, args: string[]) => Promise<string>,
 *   files: { readFile: (p: string, e: 'utf8') => Promise<string>, readdir: (p: string) => Promise<string[]>, readlink: (p: string) => Promise<string> } }} o
 */
export function systemReads({ platform, identities, commands, started, run, files, isFile = noFile }) {
  /** A process, or one of its files, that went between being listed and being read; any other failure gives the look up. */
  const gone = (error) => {
    if (['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) return '';
    throw error;
  };
  return {
    supported: platform === 'darwin' || platform === 'linux',
    table: async () => procTable(await identities(), await commands()),
    started,
    isFile,
    /** @param {number[]} pids @returns {Promise<Map<number, number[]>>} the ports each of them listens on */
    async ports(pids) {
      /** @type {Map<number, number[]>} */
      const out = new Map();
      if (platform === 'darwin') {
        const text = await run('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', pids.join(','), '-Fpn']);
        for (const [pid, names] of parseLsof(text)) out.set(pid, names.map(portIn).filter(Boolean));
        return out;
      }
      const nets = await Promise.all(['/proc/net/tcp', '/proc/net/tcp6'].map((f) => files.readFile(f, 'utf8').catch(gone)));
      const listening = parseProcNet(nets.join('\n'));
      for (const pid of pids) {
        // a process that ended meanwhile has no folder left to read
        const fds = (await files.readdir(`/proc/${pid}/fd`).catch(gone)) || [];
        const links = await Promise.all(fds.map((fd) => files.readlink(`/proc/${pid}/fd/${fd}`).catch(gone)));
        const found = links.map((l) => listening.get(/^socket:\[(\d+)\]$/.exec(l)?.[1] ?? '')).filter((p) => p !== undefined);
        if (found.length) out.set(pid, found);
      }
      return out;
    },
    /** @param {number[]} pids @returns {Promise<Map<number, string>>} each one's working folder */
    async folders(pids) {
      /** @type {Map<number, string>} */
      const out = new Map();
      if (platform === 'darwin') {
        const text = await run('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn']);
        for (const [pid, names] of parseLsof(text)) out.set(pid, names[0]);
        return out;
      }
      for (const pid of pids) {
        const cwd = await files.readlink(`/proc/${pid}/cwd`).catch(gone);
        if (cwd) out.set(pid, cwd);
      }
      return out;
    },
  };
}

/** An MCP server: its own name or script says so. The folders above the program's name do not count. */
const MCP = /(^|[-_.@])mcp($|[-_.@])|modelcontextprotocol/i;
const DEBUG_BROWSER = /--remote-debugging-(port|pipe)/;
/** Node's inspector ports and the ones beside them. */
const isDebugPort = (port, command) =>
  (port >= 9229 && port <= 9240) || [...command.matchAll(/--inspect(?:-brk)?=(?:[^\s:]*:)?(\d+)/g)].some((m) => Number(m[1]) === port);

const noFile = () => false;
/** How many words one path with spaces may be spread over. */
const PATH_WORDS = 16;

/**
 * A command line's words. The system joins the arguments with spaces, so a path that has some is put together again: the
 * words from a `/` on that together name a file.
 * @param {string} command @param {(file: string) => boolean} [isFile]
 */
export function words(command, isFile = noFile) {
  const parts = command.split(' ');
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    let word = parts[i];
    if (word.startsWith('/') && !isFile(word))
      for (let j = i + 1; j < parts.length && j < i + PATH_WORDS; j++) {
        const joined = parts.slice(i, j + 1).join(' ');
        if (isFile(joined)) {
          word = joined;
          i = j;
          break;
        }
      }
    if (word) out.push(word);
  }
  return out;
}

/** Whether a command line is an MCP server's: any of its program or script names says so. @param {string} command @param {(file: string) => boolean} [isFile] */
export function isMcp(command, isFile) {
  return words(command, isFile)
    .filter((w) => !w.startsWith('-'))
    .slice(0, 3)
    .some((w) => w.includes('modelcontextprotocol') || MCP.test(path.basename(w)));
}

const INTERPRETERS = /^(node|nodejs|bun|deno|python[\d.]*|ruby|sh|bash|zsh|php)$/i;

/** The short name a command is known by: `vite`, `http.server`, `server`. @param {string} command @param {(file: string) => boolean} [isFile] */
export function shortName(command, isFile) {
  const [first = '', ...rest] = words(command, isFile);
  const program = path.basename(first).replace(/:$/, '');
  if (!INTERPRETERS.test(program)) return program;
  const module = rest.indexOf('-m');
  if (module >= 0 && rest[module + 1]) return rest[module + 1];
  const script = rest.find((w) => !w.startsWith('-') && w !== 'run');
  return script ? path.basename(script).replace(/\.(c|m)?(j|t)s$|\.(py|rb|sh|php)$/, '') : program;
}

/**
 * The port a person opens: the lowest one that is no debugger's. 0 for a browser driven over a debug port, and for a
 * process that only has debug ports. @param {number[]} ports @param {string} command
 */
export function serverPort(ports, command) {
  if (DEBUG_BROWSER.test(command)) return 0;
  return ports.filter((p) => !isDebugPort(p, command)).sort((a, b) => a - b)[0] ?? 0;
}
