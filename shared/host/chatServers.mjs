// The wire methods for the servers a chat on a Host started (shared/chatServers.mjs): their names, feature, parsers and the reply's shape.
export const CHAT_SERVERS_FEATURE = 'chatServers';
export const CHAT_SERVERS_METHOD = 'host.chatServers';
export const CHAT_SERVER_STOP_METHOD = 'host.chatServerStop';

const text = (/** @type {unknown} */ v, /** @type {string} */ what, /** @type {(m: string) => Error} */ bad) => {
  if (typeof v !== 'string' || !v || v.length > 200) throw bad(`${what} is missing.`);
  return v;
};

/** @param {(message: string) => Error} bad */
export const chatServerParsers = (bad) => ({
  [CHAT_SERVERS_METHOD]: (/** @type {any} */ p) => ({ chatId: text(p.chatId, 'The chat', bad) }),
  [CHAT_SERVER_STOP_METHOD]: (/** @type {any} */ p) => ({ chatId: text(p.chatId, 'The chat', bad), id: text(p.id, 'The server', bad) }),
});

/** A Host's rows as the app draws them: known fields only, and never more than a chat could have. @param {any} reply */
export function readChatServers(reply) {
  if (!Array.isArray(reply?.servers)) return [];
  return reply.servers
    .filter((/** @type {any} */ s) => typeof s?.id === 'string' && typeof s.name === 'string' && Number.isInteger(s.port) && s.port > 0)
    .slice(0, 50)
    .map((/** @type {any} */ s) => ({
      id: s.id.slice(0, 200),
      name: s.name.slice(0, 100),
      url: `http://localhost:${s.port}`,
      port: s.port,
      status: 'ready',
      live: true,
      ...(s.stopping === true && { stopping: true }),
    }));
}
