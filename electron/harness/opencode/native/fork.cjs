// Forking a session of `opencode serve` before one of the user's messages, for a rewind or a branch: the fork holds what came
// before, under message ids of its own. A rewind also puts the folder's files back to how that message found them
// (opencode can only do that in a git folder).
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { RpcError } = require('../../acp/rpc.cjs');

const PAGE = 200;

/** Whether a folder is in a git work tree: opencode keeps the files to restore only there. */
function inGit(/** @type {string} */ folder) {
  if (fs.existsSync(path.join(folder, '.git'))) return true;
  const parent = path.dirname(folder);
  return parent !== folder && inGit(parent);
}

/** The ids of the user's messages in a session, oldest first. @returns {Promise<string[]>} */
async function userMessages(/** @type {any} */ agent, /** @type {string} */ sessionID) {
  /** @type {string[]} */
  const ids = [];
  /** @type {string | null} */
  let cursor = null;
  do {
    /** @type {any} */
    const found = await agent
      .api()
      .call('session.messages', { path: { sessionID }, query: { limit: PAGE, ...(cursor ? { cursor } : { order: 'asc', type: 'user' }) } });
    const page = found?.data ?? [];
    ids.push(...page.filter((/** @type {any} */ m) => m.type === 'user').map((/** @type {any} */ m) => m.id));
    cursor = page.length ? (found.cursor?.next ?? null) : null;
  } while (cursor);
  return ids;
}

const idle = (/** @type {any} */ s) => {
  if (s.run) throw new RpcError(-32603, 'opencode is still working on the last message');
};

/**
 * @param {any} agent the OpencodeAgent @param {any} s the session
 * @param {string | null} [messageId] fork before it (all of the session without one)
 * @returns {Promise<{ sessionId: string, ids: Record<string, string> }>} `ids`: each kept message's id, there and here
 */
async function forkSession(agent, s, messageId) {
  idle(s);
  const before = await userMessages(agent, s.id);
  if (messageId && !before.includes(messageId)) throw new RpcError(-32603, 'opencode no longer has that message');
  const forked = (await agent.api().call('session.fork', { path: { sessionID: s.id }, body: messageId ? { before: messageId } : {} })).data;
  const after = await userMessages(agent, forked.id);
  return { sessionId: forked.id, ids: Object.fromEntries(after.map((id, i) => [before[i], id])) };
}

/**
 * Puts the files back to how a message found them. Staged, not committed: the session keeps its messages, and the files
 * come forward again with `unrestoreSession`.
 */
async function restoreSession(/** @type {any} */ agent, /** @type {any} */ s, /** @type {string} */ messageID) {
  idle(s);
  const staged = await agent.api().call('revert.stage', { path: { sessionID: s.id }, body: { messageID, files: true } });
  return { files: staged?.data?.files?.length ?? 0 };
}

async function unrestoreSession(/** @type {any} */ agent, /** @type {any} */ s) {
  await agent.api().call('revert.clear', { path: { sessionID: s.id } });
  return {};
}

module.exports = { forkSession, restoreSession, unrestoreSession, userMessages, inGit };
