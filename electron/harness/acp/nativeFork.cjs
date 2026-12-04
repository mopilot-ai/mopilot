// A chat's session forked at one of its turns, where its agent can (a harness's own server, acp/native.cjs): a new
// transcript over a native session that holds what came before the cut, for a rewind or a branch. A rewind also puts the
// files back, which stays undoable until the chat has moved to the fork.
const crypto = require('node:crypto');
const { recordedOf } = require('./settings.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * @typedef {{ key: string, nativeId: string, files: number, undo: () => Promise<void> }} Forked
 * `undo`: the files as they were and the fork's transcript gone, for a chat that could not move to it
 */

/**
 * @param {any} host the AcpHost @param {string} key the chat's session
 * @param {object} o
 * @param {number | null} o.keep how many of the session's turns come before the cut (all with null)
 * @param {number} [o.from] the first of them the new transcript holds: a segment that came back to a session starts partway
 * @param {boolean} [o.restore] also put the files back to how the first dropped turn found them
 * @returns {Promise<Forked | null>} null: this session can't be forked there
 */
async function forkAt(host, key, { keep, from = 0, restore = false }) {
  const found = /^acp:([^:]+):/.exec(key);
  // only a harness whose own server may run its chats: any other session is not even opened for this
  if (!found || !host.nativeOn(found[1])) return null;
  const chat = await host.live(key);
  if (!chat.agent?.native || chat.prompting) return null;
  await host.items.flush?.(key);
  const records = await host.items.readAsync(key);
  const turns = records.filter((/** @type {any} */ r) => r.t === 'user');
  const count = keep ?? turns.length;
  if (from < 0 || count < from || count > turns.length) return null;
  const cut = turns[count];
  const inputs = new Map(records.filter((/** @type {any} */ r) => r.t === 'input').map((/** @type {any} */ r) => [r.turnId, r.messageId]));
  // a turn with no message of its own there (a command, a compaction, one from before this server ran the chat) can't be cut at
  const messageId = cut ? inputs.get(cut.turnId) : null;
  if (cut && !messageId) return null;
  const forked = await chat.agent.request('mopilot/fork', { sessionId: chat.sessionId, messageId });
  const nativeId = crypto.randomUUID();
  const next = `acp:${found[1]}:${nativeId}`;
  const discard = () => host.items.remove(next);
  try {
    write(host, chat, next, forked, records, { first: turns[from], end: cut, from });
    await host.items.flush?.(next);
    if (!restore || !messageId) return { key: next, nativeId, files: 0, undo: async () => discard() };
    const { files } = await chat.agent.request('mopilot/restore', { sessionId: chat.sessionId, messageId });
    const undo = async () => {
      discard();
      const live = await host.live(key);
      await live.agent.request('mopilot/unrestore', { sessionId: live.sessionId });
    };
    return {
      key: next,
      nativeId,
      files,
      undo: () => undo().catch((error) => noteIgnored('put back the files of an unfinished rewind', error)),
    };
  } catch (error) {
    discard();
    throw error;
  }
}

/** The fork's transcript: its session, then the records of the turns it shows, then the chat's settings as they are now. */
function write(host, chat, next, forked, records, { first, end, from }) {
  host.items.append(next, { t: 'session', harness: chat.harness, sessionId: forked.sessionId, cwd: chat.cwd, at: host.now() });
  // from the first turn shown (the session's start when it shows them all) up to the cut
  const start = from === 0 ? 0 : first ? records.indexOf(first) : records.length;
  const stop = end ? records.indexOf(end) : records.length;
  for (const record of records.slice(start, stop)) {
    if (record.t === 'session' || record.t === 'mode' || record.t === 'config') continue;
    // a kept message has an id of its own in the fork
    const there = record.t === 'input' ? forked.ids[record.messageId] : null;
    if (record.t !== 'input') host.items.append(next, record);
    else if (there) host.items.append(next, { ...record, messageId: there });
  }
  const settings = recordedOf(records);
  if (settings.mode) host.items.append(next, { t: 'mode', modeId: settings.mode, at: host.now() });
  for (const [configId, value] of Object.entries(settings.config))
    host.items.append(next, { t: 'config', configId, value, at: host.now() });
}

module.exports = { forkAt };
