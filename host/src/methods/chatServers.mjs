// The Host's handlers for `host.chatServers` and `host.chatServerStop`: the same finder as on the Mac (shared/chatServers.mjs) over this machine's processes. A chat an app asked about lately counts as on screen.
import { createRequire } from 'node:module';
import { createChatServers } from '../../../shared/chatServers.mjs';

import { CHAT_SERVERS_METHOD, CHAT_SERVER_STOP_METHOD } from '../../../shared/host/chatServers.mjs';

const require = createRequire(import.meta.url);
const { watchedRoots } = require('../../../electron/platform/processTree.cjs');
const { localReads } = require('../../../electron/platform/chatServersRun.cjs');

/** How long after an app last asked a chat still counts as on screen: longer than the app waits between two asks. */
export const ASKED_MS = 20_000;
const TICK_MS = 1000;

/**
 * @param {{ runtime?: any, chatVisible?: (who: any) => ((id: string) => boolean) | undefined }} deps
 * @param {{ reads?: any, roots?: () => any[], now?: () => number, every?: (fn: () => void, ms: number) => unknown }} [o]
 */
export default (
  { runtime, chatVisible },
  { reads = localReads(), roots = watchedRoots, now = Date.now, every = (fn, ms) => setInterval(fn, ms).unref() } = {},
) => {
  /** @type {Map<string, number>} */
  const asked = new Map();
  /** @type {Set<string>} */
  const running = new Set();
  /** @type {Map<string, string>} */
  const folders = new Map();
  const host = runtime?.host;
  const chatOf = (/** @type {string} */ key) => runtime?.controller?.chatOf(key) ?? key;
  host?.on('event', (/** @type {any} */ e) => {
    if (e?.kind === 'turnStart') running.add(chatOf(e.key));
    else if (e?.kind === 'turnEnd') running.delete(chatOf(e.key));
  });
  // the folder a message works in, told by the chat effect every agent's message passes (../chatEffects.mjs)
  host?.on('sending', (/** @type {any} */ p) => p?.cwd && folders.set(chatOf(p.key), p.cwd));
  const tracker = createChatServers({
    reads,
    now,
    roots: () => roots().map((w) => ({ pid: w.root, known: w.known, chatId: w.owner ? chatOf(w.owner) : null })),
    chats: () => {
      for (const [id, at] of asked) if (now() - at > ASKED_MS) asked.delete(id);
      return [...new Set([...asked.keys(), ...running])].map((chatId) => ({
        chatId,
        onScreen: asked.has(chatId),
        running: running.has(chatId),
      }));
    },
    folderOf: (chatId) => folders.get(chatId) ?? null,
  });
  const tick = () => tracker.tick().catch(() => undefined);
  if (host) every(tick, TICK_MS);
  const hidden = (/** @type {string} */ chatId, /** @type {any} */ who) => chatVisible?.(who)?.(chatId) === false;
  return {
    handlers: {
      [CHAT_SERVERS_METHOD]: async (/** @type {any} */ p, /** @type {unknown} */ _kind, /** @type {any} */ who) => {
        if (hidden(p.chatId, who)) return { servers: [] };
        asked.set(p.chatId, now());
        await tick();
        return {
          servers: tracker.list(p.chatId).map(({ id, name, port, stopping }) => ({ id, name, port, stopping })),
        };
      },
      [CHAT_SERVER_STOP_METHOD]: async (/** @type {any} */ p, /** @type {unknown} */ _kind, /** @type {any} */ who) => ({
        stopped: !hidden(p.chatId, who) && (await tracker.stop(p.chatId, p.id)),
      }),
    },
  };
};
