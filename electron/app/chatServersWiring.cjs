// The Mac's side of "the servers this chat started" (shared/chatServers.mjs): which processes are a chat's, which chats are looked at, and a terminal that prints a server's address.
const { createChatServers } = require('../../shared/chatServers.mjs');
const { localReads } = require('../platform/chatServersRun.cjs');
const { watchedRoots } = require('../platform/processTree.cjs');
const terminals = require('../platform/pty.cjs');
const { agentTabOf } = require('../capabilities/tools/terminalTools.cjs');
const { findLocalUrl, portOf, probePort } = require('../capabilities/browser/devPreview/launch.cjs');
const { noteIgnored } = require('../ignored.cjs');

const TICK_MS = 1000;
/** How often, and how many times, a printed address is tried before the next look has to find it. */
const PROBE_MS = 500;
const PROBE_TRIES = 60;
/** How long a printed address that turned out to be no chat's server does not ask for another look. */
const PRINT_AGAIN_MS = 60_000;
const RUNNING = ['running', 'awaitingUser'];
const AGENT_TERMINAL = 'terminal-chat:';

/** The chat a window shows: the one its terminal was used from. */
const shownIn = (viewedBy, windowId) => {
  const view = viewedBy?.get(windowId);
  return view ? (view.focused ?? view.primary ?? null) : null;
};

/** The chat of the last command typed at or before `ms`; a process older than every command is nobody's. */
const chatAt = (enters) => (ms) => enters.findLast((e) => e.at <= ms)?.chatId ?? null;

/** A tab the agent opened is its chat's, until a person's command is the later one: then as in their own terminal. */
function agentTab(pid, tab, enters) {
  const person = (ms) => {
    const typed = enters.findLast((e) => e.at <= ms);
    return typed && typed.at > (tab.typed.findLast((at) => at <= ms) ?? 0) ? typed : null;
  };
  return { pid, chatAt: (ms) => person(ms)?.chatId ?? tab.chatId, personAt: (ms) => !!person(ms) };
}

/**
 * @param {object} o
 * @param {any} o.live
 * @param {(channel: string, ...args: any[]) => void} o.broadcastAll
 * @param {Map<number, any>} [o.viewedBy] the chats each window shows
 * @param {any} [o.reads] @param {() => any[]} [o.roots] @param {any} [o.pty]
 * @param {(port: number) => Promise<boolean>} [o.probe] @param {(fn: () => void, ms: number) => unknown} [o.every]
 * @param {(ms: number) => Promise<unknown>} [o.wait] @param {() => number} [o.now]
 */
function createChatServersWiring({
  live,
  broadcastAll,
  viewedBy,
  reads = localReads(),
  roots = watchedRoots,
  pty = terminals,
  probe = probePort,
  every = (fn, ms) => setInterval(fn, ms).unref(),
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()),
  now = Date.now,
}) {
  const chatOf = (key) => live.controller?.chatOf(key) ?? key;

  const allRoots = () => {
    const agents = roots().map((w) => ({ pid: w.root, known: w.known, chatId: w.owner ? chatOf(w.owner) : null }));
    const shells = pty.list().map(({ key, pid, enters }) => {
      if (key.startsWith(AGENT_TERMINAL)) return { pid, chatId: chatOf(key.slice(AGENT_TERMINAL.length)) };
      const tab = agentTabOf(key);
      // a person's terminal is the chat they typed from, and stopping there asks first
      return tab ? agentTab(pid, tab, enters) : { pid, chatAt: chatAt(enters) };
    });
    // a terminal is also watched as a process tree; what is known about its chat wins
    const owned = new Set(shells.map((s) => s.pid));
    return [...agents.filter((a) => !owned.has(a.pid)), ...shells];
  };

  const watched = () => {
    const onScreen = new Set([...(viewedBy?.values() ?? [])].flatMap((v) => v.visible ?? []));
    const running = new Set((live.sessions?.all() ?? []).filter((id) => RUNNING.includes(live.sessions.get(id).turn)));
    return [...new Set([...onScreen, ...running])].map((chatId) => ({
      chatId,
      onScreen: onScreen.has(chatId),
      running: running.has(chatId),
    }));
  };

  const folderOf = async (chatId) => {
    try {
      return await live.devPreviews?.projectOf?.(chatId);
    } catch (error) {
      noteIgnored("read a chat's folder", error);
      return null;
    }
  };

  const tracker = createChatServers({
    reads,
    roots: allRoots,
    chats: watched,
    folderOf,
    onChange: (chatId) => broadcastAll('previews:changed', { chatId }),
    now,
    ignored: noteIgnored,
  });

  /** Printed ports that were looked for and are no chat's server. @type {Map<number, number>} */
  const nobodys = new Map();
  /** Ports a terminal named that are being waited for. */
  const waiting = new Set();
  async function printed(data) {
    const url = findLocalUrl(data);
    const port = url ? Number(portOf(url)) : 0;
    // a server that logs its address with every request is listed already, or was looked for a moment ago
    if (!port || waiting.has(port) || tracker.printed(port) || now() - (nobodys.get(port) ?? -Infinity) < PRINT_AGAIN_MS) return;
    waiting.add(port);
    try {
      for (let tries = 0; tries < PROBE_TRIES; tries++) {
        if (await probe(port)) {
          await tracker.lookAfresh();
          if (!tracker.listed(port)) nobodys.set(port, now());
          return;
        }
        await wait(PROBE_MS);
      }
    } finally {
      waiting.delete(port);
    }
  }

  // optional: a caller's stand-in for the terminals may have none
  pty.observe?.({
    shownChat: (windowId) => shownIn(viewedBy, windowId),
    output: (data) => {
      printed(data).catch((error) => noteIgnored('look for a server a terminal named', error));
    },
  });
  every(() => {
    tracker.tick().catch((error) => noteIgnored('look for the servers chats started', error));
  }, TICK_MS);
  return tracker;
}

module.exports = { createChatServersWiring };
