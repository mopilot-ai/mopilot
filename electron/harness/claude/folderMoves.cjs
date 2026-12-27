// What moving a chat to another folder asks of Claude Code: a linked copy of its session there, and the end of the process it leaves.
const { createLinkedClaudeFork } = require('./linkedFork.cjs');

/**
 * @param {Pick<import('./state.cjs').ClaudeState, 'sdk' | 'markOwn' | 'sessions' | 'resumeAt'>} state
 * @param {(sessionId: string) => Promise<string | null>} findTranscript
 * @param {Pick<ReturnType<typeof import('./sessions.cjs').createSessions>, 'remote' | 'retireChat'>} cliSessions
 */
const folderMoves = (state, findTranscript, { remote, retireChat }) => {
  const copy = createLinkedClaudeFork({ sdk: () => state.sdk(), findTranscript, mark: state.markOwn });
  return {
    /**
     * The copy ends where an edit not sent yet cut the conversation (sessions.cjs rewind), as the chat shows it.
     * @param {string} sessionId @param {string} cwd @param {Parameters<typeof copy>[2]} [options]
     */
    forkLinkedSession: (sessionId, cwd, options) => copy(sessionId, cwd, { ...options, upTo: state.resumeAt.get(`claude:${sessionId}`) }),
    /**
     * The chat went on in session `to`: no process is left in the old folder, where a Remote Control link would go on
     * taking messages from claude.ai. The link is made again by the chat's next one.
     * @param {string} chatId @param {string} from @param {string} to
     */
    chatMoved(chatId, from, to) {
      remote.carry(from, to, state.sessions.get(`claude:${from}`));
      retireChat(chatId);
    },
  };
};

module.exports = { folderMoves };
