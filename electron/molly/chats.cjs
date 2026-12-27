// A bot's chats: its Home Chat (one at a time, made in the bot's home folder on the bot's harness and model), side chats, and worker chats. They are ordinary MoPilot chats tagged in their meta, which every list hides; the first Home Chat is sent a first-run message so the bot speaks first.

const path = require('node:path');
const crypto = require('node:crypto');
const { botChatMeta, botOfMeta, botRoleOf, isBotMeta } = require('../../shared/molly/chat.mjs');
const { firstRunText } = require('../../shared/molly/soul.mjs');
const { templateKickoff, templateOf } = require('../../shared/molly/templates.mjs');
const { byFamily, familyOf } = require('../session/contract/route.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { needOf } = require('../../shared/attention.mjs');
const { authoredInput } = require('../session/authoredInput.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** Where request chats work, under the bots' root; no bot's slug holds a dot. */
const REQUESTS = '.requests';
/** The chat meta key of a request chat that works in a folder of its own. */
const APART_KEY = 'botApart';
/** The roles whose chats are let go of when their bot is deleted. */
const RELEASED_ROLES = ['home', 'side', 'worker', 'group'];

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
 *           changed: (chatId: string) => void, confines?: (kind: string) => boolean, settleAgent?: (bot: any) => Promise<any> }} o `settleAgent`: the bot
 *           its first chat is made for, on an agent that can run; `confines`: whether a request chat on a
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
  settleAgent = async (bot) => bot,
}) {
  const isUsable = (id) => {
    if (typeof id !== 'string' || !id || chats.isDeleted?.(id)) return false;
    const meta = chats.records.get(id)?.meta;
    return !!meta && meta.archived == null;
  };

  /** A chat's live session, or null for one the app does not follow now (reading it would make one). */
  const liveOf = (chatId) => (controller?.state?.has?.(chatId) === false ? null : (controller?.state?.get?.(chatId) ?? null));

  /** What a chat waits on its owner for: 'approval', 'question', or null. No ordinary list shows a bot's chats, so its own pages say it. */
  function needsOf(chatId) {
    const state = liveOf(chatId);
    return needOf(state) ?? (state?.turn === 'awaitingUser' ? 'approval' : null);
  }
  /** What each bot chat waited for when its pages were last told. */
  const told = new Map();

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
        needs: needsOf(id),
      }))
      .sort((a, b) => b.at - a.at);
  }

  function current(botId, role) {
    return list(botId).find((c) => c.role === role)?.chatId ?? null;
  }

  async function create(asked, role, item = null, overrides = {}) {
    // a bot's first chat settles the agent the app picked for it (agentPick.cjs)
    const bot = list(asked.id).length ? asked : await settleAgent(asked);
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

  /**
   * Lets go of a bot's own chats (home, side, worker and group), when the bot is deleted: each loses the bot's tags, so it is
   * an ordinary chat, and goes to Archived chats, from where it can be restored. Nothing is deleted. A chat that answered
   * someone outside and a background run's chat stay tagged and hidden: opened as ordinary chats they would lose their limits.
   * Returns the chats released.
   */
  function release(botId, at) {
    const ids = [...chats.records]
      .filter(([, r]) => botOfMeta(r.meta) === botId && RELEASED_ROLES.includes(String(botRoleOf(r.meta))))
      .map(([id]) => id);
    for (const id of ids) {
      const archived = chats.records.get(id)?.meta?.archived ?? at;
      chats.patchMeta(id, { bot: null, botRole: null, botItem: null, botApart: null, archived });
      if (changed) changed(id);
    }
    return ids;
  }

  /**
   * Sends one message and answers once the chat has it: its harness took it, or it goes next after the turn that runs. One
   * the harness refused (signed out, out of usage) is taken back out of the chat's queue, where the app keeps it, and
   * thrown with the reason: the wait or the click it came from tries again, so it never also goes out by itself later.
   * `keep` leaves it in the queue instead.
   */
  async function deliver(chatId, item, { keep = false } = {}) {
    const receipt = await send(chatId, item);
    const refused = receipt?.action === 'failed' || (receipt?.action === 'queued' && typeof receipt.error === 'string');
    if (!refused) return receipt;
    if (!keep) controller?.removeQueued?.(chatId, item.id);
    throw new Error(receipt.error || 'The harness did not accept the message.');
  }

  /** The bot can be woken with a message no human wrote, shown as MoPilot's in the transcript. */
  const tell = (chatId, text, title, options = {}) =>
    deliver(chatId, authoredInput(chats, chatId, text, { by: 'mopilot', title }), options);

  /** What the owner said outside the chat's composer (an answer on an item): their own message, shown as theirs, after the turn that runs. */
  const say = (chatId, text) =>
    deliver(chatId, { id: crypto.randomUUID(), text, attachments: [], opts: { human: true }, followUp: 'queue', viaItem: true });

  /** The Home Chats being made, by bot: whoever asks meanwhile waits for that one, so a bot never gets two. */
  const making = new Map();
  async function makeHome(bot, kickoff) {
    const chatId = await create(bot, 'home');
    if (changed) changed(chatId);
    if (kickoff) {
      try {
        // a bot made from a template is also told what the template is for and what to offer
        const text = firstRunText({ name: bot.name, purpose: bot.purpose }) + templateKickoff(templateOf(bot.settings?.template));
        // one the agent refused stays first in the chat's queue: the bot still meets its owner once the agent works
        await tell(chatId, text, `${bot.name} is new`, { keep: true });
      } catch (error) {
        noteIgnored(`send ${bot.name} its first-run message`, error);
      }
    }
    return { chatId, created: true };
  }

  return {
    list,
    current,
    create,
    tell,
    say,
    isUsable,
    release,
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
      const onItsWay = making.get(bot.id);
      if (onItsWay) return { chatId: (await onItsWay).chatId, created: false };
      const made = makeHome(bot, kickoff);
      making.set(bot.id, made);
      try {
        return await made;
      } finally {
        making.delete(bot.id);
      }
    },
    /** A new side chat (or a worker chat for an item, or a background run's chat), always fresh. */
    async open(bot, role = 'side', item = null, overrides = {}) {
      const chatId = await create(bot, role, item, overrides);
      if (changed) changed(chatId);
      return { chatId, created: true };
    },
    /** What a chat's turn is doing: 'approval' or 'question' (waiting on its owner), 'running' or 'idle'. */
    stateOf: (chatId) => needsOf(chatId) ?? (liveOf(chatId)?.turn === 'running' ? 'running' : 'idle'),
    /** Whether a message waits in the chat's queue to be sent (one a pause holds does not count). */
    hasQueued: (chatId) => !!liveOf(chatId)?.queue?.some((q) => !controller?.pauseHolds?.(chatId, q.id)),
    /** Whether a chat began or stopped waiting on its owner since the pages were last told. */
    needsChanged(chatId) {
      const needs = needsOf(chatId);
      if ((told.get(chatId) ?? null) === needs) return false;
      if (needs) told.set(chatId, needs);
      else told.delete(chatId);
      return true;
    },
    working(chatId) {
      const turn = liveOf(chatId)?.turn;
      return turn === 'running' || turn === 'awaitingUser';
    },
    isBotChat: (chatId) => isBotMeta(chats.records.get(chatId)?.meta),
    botOf: (chatId) => botOfMeta(chats.records.get(chatId)?.meta),
  };
}

module.exports = { createBotChats, REQUESTS };
