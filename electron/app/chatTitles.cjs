// The app's chat names across harnesses (session/chatTitle.cjs): how main names and reads each harness's native session.
const { createChatTitles } = require('../session/chatTitle.cjs');
const { TITLE_MS } = require('../harness/autoTitle.cjs');

/**
 * @param {any} live main's late-bound services: chats, codex, claudeTurns, acpHost, terminalChats
 */
function appChatTitles(live) {
  return createChatTitles({
    record: (chatId) => live.chats?.records.get(chatId),
    families: {
      codex: {
        rename: (t, name) => live.codex.threadRename(t.nativeId, name),
        generate: (t, prompt) => live.codex.writeTitle(t.nativeId, prompt),
        // the name the app-server last told, else the thread's own (a chat not opened since MoPilot started)
        read: async (t) => live.codex.meta?.get(t.nativeId)?.name || (await live.codex.threadRead(t.nativeId))?.thread?.name || null,
      },
      // the user's (or MoPilot's) custom title, never the CLI's own ai-title (harness/claude/userTitle.cjs)
      claude: {
        rename: (t, name) => live.claudeTurns.api.rename(t.nativeId, name),
        // the chat's login writes it: the warm helper first, else a one-shot CLI in the session's folder
        generate: async (t, prompt, chatId) => {
          const api = live.claudeTurns.api;
          const account = live.claudeTurns.accountOf(chatId);
          return (
            (await api.title(prompt, undefined, undefined, account, chatId, { helper: true })) ??
            api.title(prompt, (await api.sessionCwd(t.nativeId)) || process.cwd(), undefined, account, chatId)
          );
        },
        read: (t) => live.claudeTurns.api.userTitle(t.nativeId),
      },
      acp: {
        rename: (t, name) => live.acpHost.rename(t.key, name, false),
        generate: (t, prompt) => live.acpHost.titleFor(t.key, prompt, TITLE_MS),
        read: async (t) => (await live.acpHost.titleOf(t.key))?.name ?? null,
      },
      terminal: {
        rename: async (t, name) => {
          if (!live.terminalChats?.rename(t.key, name))
            throw Object.assign(new Error('That terminal chat is gone.'), { code: 'not_found' });
        },
      },
    },
  });
}

/** The controller's carryName (session/controller.cjs): the session a switch moved a chat to takes the chat's name. @param {any} live */
const carryName = (live) => (/** @type {string} */ chatId) => appChatTitles(live).carry(chatId);

module.exports = { appChatTitles, carryName };
