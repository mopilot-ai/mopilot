// The tool server name MoMo's Claude Code sessions keep across app restarts (#6243, flag momo.stableToolName). Claude Code writes the names of deferred tools into the chat's history, so a name that is new at every start made each resume of MoMo's long chat add the whole tool announcement again, for good. Only MoMo's chats get this name: they load no MCP server but MoPilot's own (strictMcpConfig, harness/claude/isolation.cjs), so no .mcp.json can declare it there, and no other session's allow rules name it.
const path = require('node:path');
const { fs: nodeFs } = require('../platform/ports/fs.cjs');
const { SERVER_NAME, newServerName } = require('../capabilities/contract/session.cjs');
const { noteIgnored } = require('../ignored.cjs');

const FILE = 'tool-server-name';

/**
 * @param {{ dir: string, enabled: () => boolean, isMomoChat: (chatId: string) => boolean, fs?: typeof nodeFs }} o
 *   dir: MoMo's folder; enabled: the flag, read at every call
 * @returns {(chatId: string) => string | null} the name for this chat's session; null: the run's own name, as before
 */
function keptToolServerName({ dir, enabled, isMomoChat, fs = nodeFs }) {
  const file = path.join(dir, FILE);

  /** The saved name; null: none yet, or the file holds no name. Throws when it can't be read, so nothing replaces it. */
  const saved = () => {
    try {
      const text = String(fs.readFileSync(file, 'utf8')).trim();
      return SERVER_NAME.test(text) ? text : null;
    } catch (error) {
      if (/** @type {any} */ (error)?.code === 'ENOENT') return null;
      throw error;
    }
  };
  const made = () => {
    const next = newServerName();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, next, { mode: 0o600 });
    return next;
  };

  // read at each call, so Reset MoMo removing the file ends the name (momo/chatsReset.cjs)
  return (chatId) => {
    if (!enabled() || !isMomoChat(chatId)) return null;
    try {
      return saved() ?? made();
    } catch (error) {
      // a name that can't be read or saved would not be the same after a restart: the run's own name is no worse
      noteIgnored("keep MoMo's tool server name", error);
      return null;
    }
  };
}

module.exports = { keptToolServerName, FILE };
