// A bot's folders: its home put back when deleted (starter files, its template's skills and MEMORY.md as the store last read it) when next needed, a request chat's own folder before its next send, and the home a bot chat always works in.

const path = require('node:path');
const { ensureHome, botFolder, writeSkills, writeMemory } = require('./home.cjs');
const { REQUESTS } = require('./chats.cjs');
const { isBotMeta, botOfMeta, botRoleOf } = require('../../shared/molly/chat.mjs');
const { templateOf, TEMPLATE_SKILLS } = require('../../shared/molly/templates.mjs');

/**
 * @param {{ fsOps: any, root: string, store: () => any, onError: (e: Error) => void, chats: any, bots: (id: string | null) => any }} o
 *   `chats`: the chats store, whose meta names a chat's bot; `bots`: a bot by id while bots are on, else null
 */
function createBotHomes({ fsOps, root, store, onError, chats, bots }) {
  /** Writes the skills a bot's template brings. */
  function addTemplateSkills(template, folder) {
    const from = template ? templateOf(template) : null;
    if (from) writeSkills(fsOps, folder, Object.fromEntries(from.skills.map((k) => [k, TEMPLATE_SKILLS[k]])));
  }

  /**
   * A deleted home made again (a written SOUL.md is lost). Built aside and renamed into place, so a rebuild that fails
   * leaves nothing and is tried again.
   */
  function rebuild(bot, folder) {
    // no bot's slug holds a dot
    const aside = `.restoring-${bot.slug}`;
    const built = botFolder(root, aside);
    try {
      fsOps.rmSync(built, { recursive: true, force: true });
      ensureHome({ fsOps, root, slug: aside, name: bot.name, id: bot.id });
      addTemplateSkills(bot.settings?.template, built);
      const memories = store()?.memory.snapshot(bot.id);
      if (memories) writeMemory(fsOps, built, memories);
      fsOps.renameSync(built, folder);
    } catch (e) {
      // what needs the folder says so itself (a send by name, a write by its own error)
      onError(/** @type {Error} */ (e));
    }
  }

  /** The bot's home folder, rebuilt first when it was deleted. */
  function folderOf(bot) {
    const folder = botFolder(root, bot.slug);
    if (!fsOps.existsSync(folder)) rebuild(bot, folder);
    return folder;
  }

  /**
   * Puts back the folder one of the bot's chats works in; false when it is neither the home nor a request chat's own
   * folder, or could not be made.
   */
  function restore(bot, cwd) {
    const home = folderOf(bot);
    if (cwd !== home) {
      if (path.dirname(cwd) !== path.join(root, REQUESTS, bot.id)) return false;
      try {
        fsOps.mkdirSync(cwd, { recursive: true, mode: 0o700 });
      } catch (e) {
        onError(/** @type {Error} */ (e));
      }
    }
    return fsOps.existsSync(cwd);
  }

  /** The bot a chat belongs to, while bots are on and it still exists, and the chat's role there; null for any other chat. */
  function chatBot(chatId) {
    const meta = chats.records?.get(chatId)?.meta;
    const bot = isBotMeta(meta) ? bots(botOfMeta(meta)) : null;
    return bot ? { bot, role: botRoleOf(meta) } : null;
  }

  /** Puts back the folder a bot chat works in (restore); false for any other chat. */
  function restoreChat(chatId, cwd) {
    const of = chatBot(chatId);
    return !!of && restore(of.bot, cwd);
  }

  /**
   * The folder a bot chat always works in, its bot's home, even when its session forgot it; null for any other chat, a
   * request chat or a worker (each works in a folder of its own that only its session knows) or a chat whose bot is gone or off.
   */
  function workspaceOf(chatId) {
    const of = chatBot(chatId);
    return of && of.role !== 'ask' && of.role !== 'worker' ? folderOf(of.bot) : null;
  }

  return { folderOf, restore, restoreChat, workspaceOf, addTemplateSkills };
}

module.exports = { createBotHomes };
