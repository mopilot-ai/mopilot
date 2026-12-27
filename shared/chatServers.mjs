// The servers each chat started (docs/dev-servers.md): the processes below its agent or terminal that listen on a TCP port, found, attributed and stopped. The Mac app and the Host use this one module.
import path from 'node:path';
import { isMcp, serverPort, shortName } from './chatServersRead.mjs';

/** How often the servers of a chat on screen are looked for, and of one that only runs. */
export const ON_SCREEN_MS = 5000;
export const RUNNING_MS = 15_000;
/** How often an idle chat on screen is looked at once QUIET_LOOKS looks in a row changed nothing of its servers. */
export const QUIET_MS = 30_000;
export const QUIET_LOOKS = 3;
/** How long a stopped server has to end by itself. */
export const STOP_GRACE_MS = 5000;
/** How far before a command's Enter the start of what it ran may be placed: Linux works a start out from a boot time it rounds. */
const START_SLACK_MS = 2000;
/** A chat whose turn ended this recently may still be the one that started a server found now. */
const RAN_MS = 30_000;

/**
 * A process whose descendants are a chat's: an agent or a terminal. `chatId` is the chat that owns it, `chatAt` the chat a
 * person's terminal was used from at a moment; with neither it serves several chats (Codex's app-server, a shared ACP agent).
 * @typedef {{ pid: number, chatId?: string | null, chatAt?: ((ms: number) => string | null) | null, personAt?: (ms: number) => boolean, known?: Map<number, number> }} Root
 * @typedef {{ chatId: string, cwd?: string | null, running: boolean, onScreen: boolean }} Watched
 * @typedef {{ id: string, chatId: string, pid: number, pgid: number, start: string, name: string, port: number, terminal: boolean, stopping: boolean }} Server
 */

const same = (rows, s) => rows.get(s.pid)?.start === s.start;

/**
 * The processes below the roots that could be a server, with the root each came from. A server runs in a process group of
 * its own, as every command does; what an agent starts for itself (its MCP servers, its helpers) stays in the agent's
 * group or says it is an MCP server.
 * @param {Map<number, import('./chatServersRead.mjs').Proc>} rows @param {Root[]} roots @param {number} self
 * @param {(file: string) => boolean} [isFile]
 */
export function candidates(rows, roots, self, isFile) {
  /** @type {Map<number, number[]>} */
  const children = new Map();
  for (const p of rows.values()) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
  const rootPids = new Set(roots.map((r) => r.pid));
  /** @type {Map<number, Root>} */
  const out = new Map();
  for (const root of roots) {
    const group = rows.get(root.pid)?.pgid ?? root.pid;
    const stack = (children.get(root.pid) ?? []).map((pid) => [pid, false]);
    // one recorded while linked stays the root's after its parent went
    for (const [pid, pgid] of root.known ?? []) if (rows.get(pid)?.pgid === pgid) stack.push([pid, false]);
    const seen = new Set();
    while (stack.length) {
      const [pid, underMcp] = /** @type {[number, boolean]} */ (stack.pop());
      const proc = rows.get(pid);
      if (!proc || seen.has(pid) || pid === self || rootPids.has(pid)) continue;
      seen.add(pid);
      const mcp = underMcp || isMcp(proc.command, isFile);
      if (!mcp && proc.pgid !== group && proc.pgid > 1) out.set(pid, root);
      for (const child of children.get(pid) ?? []) stack.push([child, mcp]);
    }
  }
  return out;
}

const inside = (folder, cwd) => cwd === folder || cwd.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/** Whether `pid` is above `other` in the process table. */
function isAbove(rows, pid, other) {
  const seen = new Set();
  for (let at = rows.get(other)?.ppid; at && !seen.has(at); at = rows.get(at)?.ppid) {
    if (at === pid) return true;
    seen.add(at);
  }
  return false;
}

/**
 * One server per process group and port: a reloader, its worker and a cluster's workers hold one socket, and the row
 * stands for the one above the others (the lowest pid when none is above).
 * @param {Map<number, import('./chatServersRead.mjs').Proc>} rows @param {Map<number, number>} ports by pid
 */
export function holders(rows, ports) {
  /** @type {Map<string, number>} */
  const held = new Map();
  for (const [pid, port] of [...ports].sort((a, b) => a[0] - b[0])) {
    const key = `${rows.get(pid).pgid}:${port}`;
    const best = held.get(key);
    if (best === undefined || isAbove(rows, pid, best)) held.set(key, pid);
  }
  return new Set(held.values());
}

/** The one chat of a shared agent that a process in `cwd` belongs to; null when it could be more than one. */
export function chatByFolder(cwd, chats, ran) {
  const matches = chats.filter((c) => c.cwd && inside(c.cwd, cwd));
  const longest = Math.max(0, ...matches.map((c) => c.cwd.length));
  const nearest = matches.filter((c) => c.cwd.length === longest);
  const busy = nearest.filter((c) => c.running || ran(c.chatId));
  const pick = busy.length ? busy : nearest;
  return pick.length === 1 ? pick[0].chatId : null;
}

/**
 * @param {object} o
 * @param {ReturnType<typeof import('./chatServersRead.mjs').systemReads>} o.reads
 * @param {() => Root[]} o.roots
 * @param {() => Watched[] | Promise<Watched[]>} o.chats the chats on screen or with a turn running
 * @param {(chatId: string) => string | null | Promise<string | null | undefined>} [o.folderOf] asked only when a shared agent's server needs its chat
 * @param {(chatId: string) => void} [o.onChange]
 * @param {(pid: number, signal: 'SIGTERM' | 'SIGKILL') => void} [o.kill]
 * @param {number} [o.self] MoPilot's own pid, never listed
 * @param {() => number} [o.now]
 * @param {(fn: () => void, ms: number) => unknown} [o.setTimer]
 * @param {(what: string, error: unknown) => void} [o.ignored]
 */
export function createChatServers({
  reads,
  roots,
  chats,
  folderOf = () => null,
  onChange = () => undefined,
  kill = (pid, signal) => process.kill(pid, signal),
  self = process.pid,
  now = Date.now,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  ignored = () => undefined,
}) {
  /** @type {Map<string, Server>} by `pid:start`, so a reused pid is another server */
  const found = new Map();
  /** @type {Map<string, number>} */
  const lookedAt = new Map();
  /** @type {Map<string, number>} */
  const ranAt = new Map();
  /** How many looks in a row changed nothing for a chat that is not running. @type {Map<string, number>} */
  const quiet = new Map();
  /** The chats on screen at the last tick: one that comes on screen starts at the short wait. @type {Set<string>} */
  let shownBefore = new Set();
  /** The chats whose servers changed since the last look ended. @type {Set<string>} */
  const changed = new Set();
  const tell = (/** @type {string} */ chatId) => {
    changed.add(chatId);
    onChange(chatId);
  };
  /** The process groups asked to stop and still in their grace. @type {Set<number>} */
  const ending = new Set();
  /** @type {Promise<void> | null} */
  let looking = null;
  const ran = (chatId) => now() - (ranAt.get(chatId) ?? -Infinity) < RAN_MS;
  const forget = (key, s) => {
    found.delete(key);
    tell(s.chatId);
  };

  async function read(watched) {
    const top = roots();
    if (!top.length && !found.size) return;
    const rows = await reads.table();
    // no table is a read that failed, not an empty computer
    if (!rows.size) return;
    for (const [key, s] of found) if (!same(rows, s)) forget(key, s);
    const under = candidates(rows, top, self, reads.isFile);
    if (!under.size) return;
    // a listening socket MoPilot or the agent left open to its children is theirs, not the child's
    const parents = [self, ...top.map((r) => r.pid).filter((pid) => rows.has(pid))];
    const ports = await reads.ports([...under.keys(), ...parents]);
    const theirs = new Set(parents.flatMap((pid) => ports.get(pid) ?? []));
    const listening = [];
    /** @type {Map<number, number>} */
    const opened = new Map();
    for (const pid of under.keys()) {
      const port = serverPort(
        (ports.get(pid) ?? []).filter((p) => !theirs.has(p)),
        rows.get(pid).command,
      );
      if (port) opened.set(pid, port);
    }
    const shown = holders(rows, opened);
    for (const [pid, root] of under) {
      const proc = rows.get(pid);
      const port = shown.has(pid) ? opened.get(pid) : 0;
      const key = `${pid}:${proc.start}`;
      const known = found.get(key);
      if (!port) {
        // it closed its port, or one above it holds the same one: no server of its own
        if (known) forget(key, known);
      } else if (!known) listening.push({ key, proc, port, root });
      else if (known.port !== port) {
        known.port = port;
        tell(known.chatId);
      }
    }
    const shared = listening.filter((l) => !l.root.chatId && !l.root.chatAt);
    const folders = shared.length ? await reads.folders(shared.map((l) => l.proc.pid)) : new Map();
    const placed = shared.length ? await Promise.all(watched.map(async (c) => ({ ...c, cwd: c.cwd ?? (await folderOf(c.chatId)) }))) : [];
    for (const { key, proc, port, root } of listening) {
      const cwd = folders.get(proc.pid);
      const at = root.chatAt ? Number(await reads.started(proc.pid)) + START_SLACK_MS : 0;
      const chatId = root.chatId ?? (root.chatAt ? root.chatAt(at) : cwd ? chatByFolder(cwd, placed, ran) : null);
      if (!chatId) continue;
      found.set(key, {
        id: `scan:${key}`,
        chatId,
        pid: proc.pid,
        pgid: proc.pgid,
        start: proc.start,
        name: shortName(proc.command, reads.isFile),
        port,
        terminal: root.personAt ? root.personAt(at) : !!root.chatAt,
        stopping: ending.has(proc.pgid),
      });
      tell(chatId);
    }
  }

  /** One look at a time: a second ask while one runs gets that one. */
  function look(watched) {
    if (!reads.supported) return Promise.resolve();
    looking ??= (async () => {
      try {
        const list = watched ?? (await chats());
        for (const c of list) {
          lookedAt.set(c.chatId, now());
          if (c.running) ranAt.set(c.chatId, now());
        }
        await read(list);
        for (const c of list) quiet.set(c.chatId, c.running || changed.has(c.chatId) ? 0 : (quiet.get(c.chatId) ?? 0) + 1);
        changed.clear();
      } catch (error) {
        ignored('look for the servers chats started', error);
      } finally {
        looking = null;
      }
    })();
    return looking;
  }

  return {
    look: () => look(),
    /** A look that starts now or later: one already on its way may have read the ports before what was asked about. */
    async lookAfresh() {
      quiet.clear();
      await looking;
      return look();
    },
    /** Whether some chat's server is listed on the port. @param {number} port */
    listed: (port) => [...found.values()].some((s) => s.port === port),
    /**
     * A terminal named `port`: whether a row has it already. Its chat is looked at at the short wait again, for the
     * server may have been started anew.
     * @param {number} port
     */
    printed(port) {
      const rows = [...found.values()].filter((s) => s.port === port);
      for (const s of rows) quiet.delete(s.chatId);
      return rows.length > 0;
    },
    /** Called often; looks only when a chat on screen or running is due. */
    async tick() {
      // nothing was started, so there is nothing to look for
      if (!found.size && !roots().length) return;
      const watched = await chats();
      for (const c of watched) {
        if (c.running) ranAt.set(c.chatId, now());
        if (c.running || (c.onScreen && !shownBefore.has(c.chatId))) quiet.delete(c.chatId);
      }
      shownBefore = new Set(watched.filter((c) => c.onScreen).map((c) => c.chatId));
      const every = (c) => (!c.onScreen ? RUNNING_MS : (quiet.get(c.chatId) ?? 0) < QUIET_LOOKS ? ON_SCREEN_MS : QUIET_MS);
      const due = watched.some((c) => {
        const since = now() - (lookedAt.get(c.chatId) ?? -Infinity);
        // a negative time is a clock set back: the look is due
        return since < 0 || since >= every(c);
      });
      if (due) await look(watched);
    },
    /** @param {string} chatId */
    /** Somebody asking for a chat's list is looking at it: it is looked at at the short wait again. */
    list(chatId) {
      quiet.delete(chatId);
      return [...found.values()].filter((s) => s.chatId === chatId);
    },
    /**
     * Ends a server's process group, gently first and for good after STOP_GRACE_MS. False when it is not this chat's or
     * is gone already.
     * @param {string} chatId @param {string} id
     */
    async stop(chatId, id) {
      const s = found.get(String(id).slice('scan:'.length));
      if (!s || s.chatId !== chatId) return false;
      quiet.delete(chatId);
      if (s.stopping) return true;
      const rows = await reads.table();
      // the pid is read again: a signal never goes to whoever has the number now
      if (!same(rows, s) || rows.get(s.pid).pgid !== s.pgid || !(s.pgid > 1) || s.pgid === rows.get(self)?.pgid) return false;
      const members = [...rows.values()].filter((p) => p.pgid === s.pgid);
      const signal = (sig) => {
        try {
          kill(-s.pgid, sig);
        } catch (error) {
          // the group ended meanwhile
          ignored('stop a server a chat started', error);
        }
      };
      s.stopping = true;
      ending.add(s.pgid);
      onChange(chatId);
      signal('SIGTERM');
      setTimer(async () => {
        try {
          const left = await reads.table();
          if (members.some((m) => left.get(m.pid)?.start === m.start && left.get(m.pid).pgid === s.pgid)) signal('SIGKILL');
        } catch (error) {
          ignored('see whether a stopped server ended', error);
        }
        // a failed kill leaves the row, ready to be pressed again
        ending.delete(s.pgid);
        for (const row of found.values()) if (row.pgid === s.pgid) row.stopping = false;
        onChange(chatId);
        await look();
      }, STOP_GRACE_MS);
      return true;
    },
  };
}
