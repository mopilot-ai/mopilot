// A bot's chats: its Home Chat (one at a time, made in the bot's home folder on the bot's harness and model), side chats, and worker chats. They are ordinary MoPilot chats tagged in their meta, which every list hides; the first Home Chat is sent a first-run message so the bot speaks first.

const path = require('node:path');
const crypto = require('node:crypto');
const { botChatMeta, botOfMeta, botRoleOf, isBotMeta } = require('../../shared/molly/chat.mjs');
const { firstRunText } = require('../../shared/molly/soul.mjs');
const { templateKickoff, templateOf } = require('../../shared/molly/templates.mjs');
const { byFamily, familyOf } = require('../session/contract/route.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { authoredInput } = require('../session/authoredInput.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** Where request chats work, under the bots' root; no bot's slug holds a dot. */
const REQUESTS = '.requests';
/** The chat meta key of a request chat that works in a folder of its own. */
const APART_KEY = 'botApart';

/** How each harness family makes a bot chat; a bot's chat keeps its tools, unlike MoMo's coding-free one. */
const START = {
  codex: (starter, cwd, _basic, options) => starter.startCodex(cwd, null, options),
  claude: (starter, cwd, _basic, options) => starter.startClaude(cwd, null, options),
  acp: (starter, cwd, basic, options) => starter.startAcp(basic, cwd, null, options),
  terminal: () => {
    throw Object.assign(new Error('A bot cannot run in a terminal chat.'), { code: 'bad_harness' });
  },
};

/**
 * @param {{ chats: any, chatStarter: any, controller: any, root: string, fsOps: any, homeOf?: (bot: any) => string, send: (chatId: string, item: object) => Promise<any>,
 *           changed: (chatId: string) => void, confines?: (kind: string) => boolean }} o `confines`: whether a request chat on a
 *           harness kind is kept apart (requestChats.cjs); without it none is made
 */
function createBotChats({
  chats,
  chatStarter,
  controller,
  root,
  fsOps,
  homeOf = (bot) => path.join(root, bot.slug),
  send,
  changed,
  confines = () => false,
}) {
  const isUsable = (id) => {
    if (typeof id !== 'string' || !id || chats.isDeleted?.(id)) return false;
    const meta = chats.records.get(id)?.meta;
    return !!meta && meta.archived == null;
  };

  /** A bot's chats, newest first, from the chats store. */
  function list(botId) {
    return [...chats.records]
      .filter(([id, r]) => isUsable(id) && botOfMeta(r.meta) === botId)
      .map(([id, r]) => ({
        chatId: id,
        role: botRoleOf(r.meta),
        item: r.meta.botItem ?? null,
        at: r.updatedAt,
        kind: r.segments.at(-1)?.kind ?? null,
      }))
      .sort((a, b) => b.at - a.at);
  }

  function current(botId, role) {
    return list(botId).find((c) => c.role === role)?.chatId ?? null;
  }

  function create(bot, role, item = null, overrides = {}) {
    const kind = bot.harness;
    familyOf(kind);
    if (role === 'ask' && !confines(kind))
      throw Object.assign(new Error("This bot's harness can't answer requests from outside yet. A Claude Code bot can."), {
        code: 'cannot_confine',
      });
    const basic = parseKind(kind)?.basic ?? null;
    // a chat answering someone outside works in a folder apart from the bot's home: at Ask a harness may write its
    // working folder without a card, and SOUL.md, MEMORY.md and the skills there reach every other chat of the bot
    // each its own, so what one conversation writes there never loads into another's
    const apart = role === 'ask' ? path.join(REQUESTS, bot.id, crypto.randomUUID()) : null;
    const folder = apart ? path.join(root, apart) : homeOf(bot);
    if (apart) fsOps.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const meta = { ...botChatMeta({ botId: bot.id, role, item }), ...(apart ? { [APART_KEY]: true } : {}) };
    const options = {
      meta,
      model: bot.model ?? null,
      effort: bot.effort ?? null,
      permission: overrides.permission ?? bot.permission,
    };
    return byFamily(START, kind)(chatStarter, folder, basic, options);
  }

  /** The bot can be woken with a message no human wrote, shown as MoPilot's in the transcript. */
  function tell(chatId, text, title, body = null) {
    const item = authoredInput(chats, chatId, text, { by: 'mopilot', title, body });
    return send(chatId, item);
  }

  return {
    list,
    current,
    create,
    tell,
    isUsable,
    /** Whether a request chat may go on: it works in a folder of its own, as every one made now does, on a harness that keeps it apart. */
    isApart(chatId) {
      const record = chats.records.get(chatId);
      return record?.meta?.[APART_KEY] === true && confines(record.segments.at(-1)?.kind ?? '');
    },
    /**
     * The bot's Home Chat, made when there is none. `kickoff`: a new one is sent the first-run message, so the bot
     * speaks first. Returns the chat and whether this call made it.
     */
    async ensureHome(bot, { kickoff = false } = {}) {
      const existing = current(bot.id, 'home');
      if (existing) return { chatId: existing, created: false };
      const chatId = await create(bot, 'home');
      if (changed) changed(chatId);
      if (kickoff) {
        try {
          // a bot made from a template is also told what the template is for and what to offer
          const kickoff = firstRunText({ name: bot.name, purpose: bot.purpose }) + templateKickoff(templateOf(bot.settings?.template));
          await tell(chatId, kickoff, `${bot.name} is new`);
        } catch (error) {
          // the chat exists; its next message can still start the first run
          noteIgnored(`send ${bot.name} its first-run message`, error);
        }
      }
      return { chatId, created: true };
    },
    /** A new side chat (or a worker chat for an item, or a background run's chat), always fresh. */
    async open(bot, role = 'side', item = null, overrides = {}) {
      const chatId = await create(bot, role, item, overrides);
      if (changed) changed(chatId);
      return { chatId, created: true };
    },
    send: tell,
    working(chatId) {
      const state = controller?.state?.get?.(chatId);
      return !!state && (state.turn === 'running' || state.turn === 'awaitingUser');
    },
    isBotChat: (chatId) => isBotMeta(chats.records.get(chatId)?.meta),
    botOf: (chatId) => botOfMeta(chats.records.get(chatId)?.meta),
  };
}

module.exports = { createBotChats, REQUESTS };
