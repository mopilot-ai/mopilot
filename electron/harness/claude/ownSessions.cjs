// MoPilot's own Claude Code sessions on disk (#5576, Phase 4): how a chat's CLI keeps its transcript, and the mark a new one gets (an empty file named by its session id in `mopilot-sessions/` of this user's shared Claude folder, the one the native list reads, whichever login's folder the CLI runs in), so a list of the sessions a person started outside MoPilot leaves MoPilot's out by their id alone, never by reading a conversation. @host-portable: loads in the Host process without Electron (host/boundary.json).
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { sharedRoot } = require('../../platform/claudeHome.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** The folder of marks, in this user's shared Claude folder. */
const MARKS = 'mopilot-sessions';
/** A mark's name: a session id, and nothing that could name another folder. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Errors that mean "no marks here": the folder was never made, or is not this user's to read. */
const NONE = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'];

/**
 * Marks a session as MoPilot's before its CLI writes a line, so it is never listed as a session started outside MoPilot. The mark always goes to the shared folder the native list reads (`ownSessionIds`' default), never a login's own folder: a second login's transcripts reach the shared `projects` through its link (accounts.cjs), so its marks must too. The mark is an empty file (no content of the chat); a link in its place is not followed. A mark that cannot be written leaves the chat as it is: it may then be listed twice, and nothing else changes.
 * @param {string} id
 * @param {string} [root] default: this user's shared Claude folder, where the native list looks
 */
async function markOwnSession(id, root = sharedRoot()) {
  if (!SESSION_ID.test(id)) return;
  const dir = path.join(root, MARKS);
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const { O_WRONLY, O_CREAT, O_NOFOLLOW } = fs.constants;
    await (await fs.promises.open(path.join(dir, id), O_WRONLY | O_CREAT | O_NOFOLLOW, 0o600)).close();
  } catch (error) {
    noteIgnored("mark a Claude Code session as MoPilot's", error);
  }
}

/**
 * Takes a session's mark away once MoPilot deleted its transcript, so no mark outlives its session. None there is nothing to do; one that cannot be removed stays (an empty file naming a session that is gone, listed by no one).
 * @param {string} id
 * @param {string} [root] default: this user's shared Claude folder, where marks are written
 */
async function unmarkOwnSession(id, root = sharedRoot()) {
  if (!SESSION_ID.test(id)) return;
  try {
    await fs.promises.unlink(path.join(root, MARKS, id));
  } catch (error) {
    noteIgnored("remove a deleted Claude Code session's mark", error, NONE);
  }
}

/**
 * The sessions MoPilot marked in a config folder, by one listing of the marks' folder (no mark is opened). None there, or none readable, is an empty set: those sessions are listed, as before the marks.
 * @param {string} [config] default: this user's
 * @returns {Promise<Set<string>>}
 */
async function ownSessionIds(config = sharedRoot()) {
  try {
    const names = await fs.promises.readdir(path.join(config, MARKS));
    return new Set(names.filter((n) => SESSION_ID.test(n)));
  } catch (error) {
    noteIgnored("list MoPilot's Claude Code session marks", error, NONE);
    return new Set();
  }
}

/**
 * How a chat's CLI keeps its transcript, set on its SDK options: a side chat branches off another session and writes none, a resumed chat goes on in its own, a new one is named by MoPilot and marked as MoPilot's, and a temporary chat writes nothing (and is not marked).
 * @param {Record<string, any>} options the SDK options, changed in place
 * @param {{ forkFrom?: string, resume?: boolean, sessionId: string, ephemeral?: boolean }} opts the chat's session options
 * @param {boolean} [mark] whether a new session gets MoPilot's mark: the app's and the Host's harness say so
 * @returns {Promise<boolean>} whether the process lives only in memory (kept until its chat ends)
 */
async function keepOnDisk(options, opts, mark = false) {
  let inMemory = false;
  if (opts.forkFrom) {
    // side chat: branch off another session without writing a transcript (like Codex's ephemeral forks)
    options.resume = opts.forkFrom;
    options.forkSession = true;
    options.persistSession = false;
    inMemory = true;
  } else if (opts.resume) options.resume = opts.sessionId;
  else {
    options.sessionId = opts.sessionId;
    // the shared folder, not the login's (options.env's CLAUDE_CONFIG_DIR): the native list reads only the shared one
    if (mark && !opts.ephemeral) await markOwnSession(opts.sessionId);
  }
  if (opts.ephemeral) {
    // a temporary chat: nothing on disk, so it lives in this process on the account it started on (C10)
    options.persistSession = false;
    inMemory = true;
  }
  return inMemory;
}

module.exports = { markOwnSession, unmarkOwnSession, ownSessionIds, keepOnDisk, MARKS };
