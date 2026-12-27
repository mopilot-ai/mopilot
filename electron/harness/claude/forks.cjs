// The Claude sessions main forked for a window (claude:fork), and the one delete a window may ask for: a fork no chat took yet.
// Every other Claude delete is a whole chat's, through main's ChatDeletion (chats:delete), which retires its identity.

const { markOwnSession } = require('./ownSessions.cjs');
const { createLinkedClaudeFork, assertCopyable } = require('./linkedFork.cjs');

/**
 * @param {{ sdk: () => Promise<any>, sessions: Map<string, unknown>, retiring: Map<string, unknown>, resumeAt: Map<string, string>, markOwn?: boolean }} state
 *   the Agent SDK, the live and ending CLIs by key (`claude:<id>`), where an edit not sent yet cut a session, and whether MoPilot's sessions get its mark (ownSessions.cjs)
 * @param {(messages: any, turnUuid: string) => string | null} forkPoint the message a fork from that turn ends at
 * @param {(sessionId: string) => Promise<unknown>} deleteSession ends the session's CLI, then deletes its transcript
 * @param {(sessionId: string) => Promise<string | null>} [findTranscript] where the session's transcript file is
 * @param {(sessionId: string) => Promise<any[]>} [messages] the chat as it shows, from its first turn: the SDK's own list starts at the
 *   last compaction
 */
function createForks(
  state,
  forkPoint,
  deleteSession,
  findTranscript,
  messages = async (sessionId) => (await state.sdk()).getSessionMessages(sessionId),
) {
  /** sessions forked in this process that no chat took yet (`claude:<id>`) */
  const unclaimed = new Set();
  /** (key) => whether a chat's record names the session: every one until main's chat store answers, so none is discarded */
  let chatNames = (_key) => true;
  /** Main's chat store (electron/platform/chats.cjs names) says which sessions a chat's record names. */
  const setChatNames = (fn) => void (chatNames = fn);

  /**
   * "Fork chat from here": up to the end of that turn (D-62); without one, the whole chat as it shows (cut by an edit not sent yet). Only a fork asked for as
   * `discardable` (one of several a switched chat's fork makes, forkSwitched.ts) may be discarded, until a chat takes it.
   * With `cwd` (a moved chat's fork) the new transcript is placed in that folder, which the session then runs in.
   */
  async function fork(sessionId, turnUuid, discardable, cwd) {
    const file = findTranscript ? await findTranscript(sessionId) : null;
    if (file) await assertCopyable(file);
    // a turn ends on what was said in it: a notice after that is the app's
    const said = turnUuid ? (await messages(sessionId)).filter((m) => m.type !== 'system') : [];
    const upTo = (turnUuid ? forkPoint(said, turnUuid) : state.resumeAt.get(`claude:${sessionId}`)) ?? undefined;
    const r = cwd
      ? await createLinkedClaudeFork({ sdk: state.sdk, findTranscript })(sessionId, cwd, { upTo })
      : await (await state.sdk()).forkSession(sessionId, upTo ? { upToMessageId: upTo } : undefined);
    // the fork is a new transcript the chat resumes from now on: it is MoPilot's, never a session started outside it
    if (state.markOwn && typeof r?.sessionId === 'string') await markOwnSession(r.sessionId);
    if (discardable === true && typeof r?.sessionId === 'string' && r.sessionId) unclaimed.add(`claude:${r.sessionId}`);
    return r;
  }

  /** The session is a chat's now (a CLI ran it, a window named or opened it): it is deleted only with its chat. */
  const claim = (key) => void unclaimed.delete(key);

  /** Delete a fork a window made and could not finish (forkSwitched.ts); any other session is refused. */
  async function discard(sessionId) {
    const key = `claude:${sessionId}`;
    // taken off first: a second discard of the same fork, or one after it was taken, is refused
    if (typeof sessionId !== 'string' || !unclaimed.delete(key)) throw new Error('Only a fork no chat has taken can be discarded');
    if (state.sessions.has(key) || state.retiring.has(key) || chatNames(key))
      throw new Error('This fork belongs to a chat; delete the chat instead');
    return deleteSession(sessionId);
  }

  /** claude:fork, and claude:discardFork: a window deletes a chat only through chats:delete (ChatDeletion). */
  function register(ipcMain) {
    ipcMain.handle('claude:fork', (_e, sessionId, turnUuid, discardable, cwd) => fork(sessionId, turnUuid, discardable, cwd));
    ipcMain.handle('claude:discardFork', (_e, sessionId) => discard(sessionId));
  }

  return { fork, claim, discard, setChatNames, register };
}

module.exports = { createForks };
