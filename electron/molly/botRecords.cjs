// A bot's record: made with a home folder no other bot ever had, changed one checked field at a time, and deleted without losing its chats or its folder. No Electron imports.

const { cleanName, cleanPurpose, slugOf } = require('../../shared/molly/soul.mjs');
const { savedHarnessKind } = require('../../shared/defaultHarness.mjs');
const { templateOf } = require('../../shared/molly/templates.mjs');
const { ensureHome, botFolder } = require('./home.cjs');
const { withHarnessChoice } = require('./harnessChoice.cjs');
const { clearAgentProblem } = require('./undelivered.cjs');
const { FIRST_MADE } = require('./firstBot.cjs');

const PERMISSIONS = ['read-only', 'default', 'auto-review', 'full-access'];
const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ need: () => any, requireBot: (id: string) => any, botChats: any, homes: { folderOf: (bot: any) => string, addTemplateSkills: (template: string, folder: string) => void },
 *           fsOps: any, root: string, prefs: () => any, newId: () => string, now: () => number, stopChat?: (chatId: string) => Promise<unknown>,
 *           broadcast: (channel: string) => void, onError: (e: Error) => void }} o `stopChat`: the app's own stop for a running chat
 */
function createBotRecords({ need, requireBot, botChats, homes, fsOps, root, prefs, newId, now, stopChat, broadcast, onError }) {
  /** A slug no other bot's folder uses. */
  function freeSlug(name) {
    const base = slugOf(name);
    const taken = new Set(
      need()
        .bots.list()
        .map((b) => b.slug),
    );
    // a folder already on disk is someone's (a deleted bot's stays): a new bot never takes it
    const used = (slug) => taken.has(slug) || fsOps.existsSync(botFolder(root, slug));
    if (!used(base)) return base;
    let i = 2;
    while (used(`${base}-${i}`)) i += 1;
    return `${base}-${i}`;
  }

  /** @param {{ name?: string, purpose?: string, harness?: string | null, model?: string | null, effort?: string | null, permission?: string | null, template?: string | null }} [input] a template (shared/molly/templates.mjs) fills the name and purpose left out and brings its skills */
  function createBot(
    { name, purpose = '', harness = null, model = null, effort = null, permission = null, template = null } = /** @type {any} */ ({}),
  ) {
    const s = need();
    const from = template ? templateOf(template) : null;
    if (template && !from) throw failure('bad_template', 'No such template.');
    if (permission != null && !PERMISSIONS.includes(permission)) throw failure('bad_permission', 'Unknown permission mode.');
    const clean = cleanName(name || from?.name);
    if (from && !purpose) purpose = from.line;
    const chosen = harness || savedHarnessKind(prefs());
    if (typeof chosen !== 'string' || !chosen || chosen === 'auto') throw failure('bad_harness', 'Pick the harness this bot runs on.');
    const slug = freeSlug(clean);
    ensureHome({ fsOps, root, slug, name: clean, id: 'pending' });
    const bot = s.bots.create({
      id: newId(),
      name: clean,
      slug,
      purpose: cleanPurpose(purpose),
      harness: chosen,
      model: model || null,
      effort: effort || null,
      permission: permission || prefs()?.permission || 'default',
    });
    // once a person has had a bot, no bot is made for them again (the first one included)
    s.setting.set(FIRST_MADE, '1');
    if (!from) {
      broadcast('molly:changed');
      return bot;
    }
    homes.addTemplateSkills(from.id, homes.folderOf(bot));
    const saved = s.bots.setSettings(bot.id, { template: from.id });
    broadcast('molly:changed');
    return saved;
  }

  /** @param {Record<string, any>} [patch] */
  function updateBot(id, patch = {}) {
    const s = need();
    requireBot(id);
    const next = { ...patch };
    if (typeof next.name === 'string') next.name = cleanName(next.name);
    if (typeof next.purpose === 'string') next.purpose = cleanPurpose(next.purpose);
    if ('permission' in next && !PERMISSIONS.includes(next.permission)) throw failure('bad_permission', 'Unknown permission mode.');
    const bot = s.bots.update(id, withHarnessChoice(next, requireBot(id), failure));
    if (next.harness) clearAgentProblem(s, id); // another agent starts clean
    broadcast('molly:changed');
    return bot;
  }

  async function removeBot(id) {
    const s = need();
    const bot = requireBot(id);
    // running chats stop first (the app's own stop), so nothing runs on unseen in Archived chats
    if (stopChat) for (const chat of botChats.list(id)) if (botChats.working(chat.chatId)) await stopChat(chat.chatId).catch(onError);
    // its own chats go to Archived chats (ask and run chats stay hidden); waits end, groups drop it, the folder stays
    const released = botChats.release(id, now());
    for (const wait of s.waits.list(id)) if (wait.status === 'open') s.waits.settle(wait.id, 'canceled', 'bot deleted');
    s.bots.remove(id);
    broadcast('molly:changed');
    return { ...bot, home: botFolder(root, bot.slug), archivedChats: released.length };
  }

  return { createBot, updateBot, removeBot };
}

module.exports = { createBotRecords };
