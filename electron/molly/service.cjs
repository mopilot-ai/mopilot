// Molly's service: opens the store behind the flag, keeps Molly herself, and is the one place the page, the tools and the turn context read bots, items, waits, suggestions and memory through. No Electron imports; every side effect is injected.

const { botBlock } = require('../../shared/molly/context.mjs');
const { isBotMeta, botOfMeta, botRoleOf, botItemOf } = require('../../shared/molly/chat.mjs');
const { cleanName, cleanPurpose, slugOf, starterSoul } = require('../../shared/molly/soul.mjs');
const { savedHarnessKind } = require('../../shared/defaultHarness.mjs');
const { cleanLine } = require('../../shared/molly/items.mjs');
const { ensureHome, botFolder } = require('./home.cjs');
const { createBotHomes } = require('./homeRestore.cjs');
const { templateOf } = require('../../shared/molly/templates.mjs');
const { createBotChats } = require('./chats.cjs');
const { holdReason, chatPermission } = require('../session/peerHold.cjs');
const { createBotMemory } = require('./memory.cjs');
const { pageView } = require('./view.cjs');
const { createRhythms } = require('./rhythms.cjs');
const { createItemOps } = require('./itemOps.cjs');
const { createHanded } = require('./handed.cjs');
const { botSettings } = require('../../shared/molly/settings.mjs');
const { FIRST, ensureFirstBot } = require('./firstBot.cjs');

/** How often due waits are looked at. */
const TICK_MS = 30_000;

const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {object} o
 * @param {() => boolean} o.enabled the `molly` flag
 * @param {() => any} o.openStore opens the database; throws a StoreDamagedError for a damaged one
 * @param {string} o.dir Molly's folder in userData
 * @param {string} o.root where bot home folders live (~/.mopilot/bots)
 * @param {any} o.chats the chats store
 * @param {any} o.chatStarter ChatStarter
 * @param {any} o.controller the chat controller
 * @param {(chatId: string, item: object) => Promise<any>} o.send sends a message into a chat
 * @param {() => any} o.prefs the app's prefs
 * @param {(channel: string, payload?: unknown) => void} o.broadcast
 * @param {(error: Error) => void} [o.onError]
 * @param {() => number} [o.now]
 * @param {() => string} [o.newId]
 * @param {any} o.fsOps
 * @param {(url: string, cwd: string) => Promise<any>} [o.readPr] reads a pull request (GitHub, through gh)
 * @param {(chatId: string, scheduled: object) => void} [o.markUnattended] marks a background run's chat as nobody's
 * @param {(kind: string) => boolean} [o.confinesRequests] whether a request chat on a harness kind is kept apart
 */
function createMolly({
  enabled,
  openStore,
  dir,
  root,
  chats,
  chatStarter,
  controller,
  send,
  prefs,
  broadcast,
  onError = () => undefined,
  now = Date.now,
  newId,
  fsOps,
  readPr = async () => {
    throw new Error('Pull requests cannot be read here.');
  },
  markUnattended = () => undefined,
  confinesRequests,
}) {
  /** @type {any} */
  let store = null;
  /** @type {Error | null} */
  let error = null;
  let ticking = false;
  const homes = createBotHomes({ fsOps, root, store: () => store, onError, chats, bots: (id) => sync()?.bots.get(id) ?? null });
  const { folderOf, addTemplateSkills } = homes;
  const botChats = createBotChats({
    chats,
    chatStarter,
    controller,
    root,
    fsOps,
    homeOf: folderOf,
    send,
    changed: (id) => broadcast('chats:changed', { id, chat: chats.get(id) }),
    confines: confinesRequests,
  });
  /** @type {any} */
  let memory = null;
  const getMemory = () => (memory ??= createBotMemory({ store, fsOps, folderOf }));
  const makeId = () => (newId ? newId() : require('node:crypto').randomUUID());
  const rhythms = createRhythms({
    need: () => need(),
    sync: () => sync(),
    enabled,
    requireBot: (id) => requireBot(id),
    botChats,
    memory: getMemory,
    folderOf,
    readPr,
    markUnattended,
    broadcast,
    now,
    newId: makeId,
    fsOps,
    onError,
  });

  /** Opens or closes the store to follow the flag; a damaged store stays reported until acknowledged. */
  function sync() {
    if (!enabled()) {
      if (store) {
        store.close();
        store = null;
        memory = null;
      }
      return null;
    }
    if (store) return store;
    if (error?.name === 'StoreDamagedError' || error?.name === 'StoreNewerError') return null;
    try {
      store = openStore();
      error = null;
      memory = null;
    } catch (e) {
      error = e;
      onError(e);
    }
    return store;
  }

  function need() {
    const s = sync();
    if (!s)
      throw failure(error ? (error.name === 'StoreNewerError' ? 'newer' : 'damaged') : 'off', error ? error.message : 'Bots are off.');
    return s;
  }

  function requireBot(id) {
    const bot = need().bots.get(id);
    if (!bot) throw failure('not_found', 'No such bot.');
    return bot;
  }

  /** A slug no other bot's folder uses. */
  function freeSlug(name) {
    const base = slugOf(name);
    const taken = new Set(
      need()
        .bots.list()
        .map((b) => b.slug),
    );
    if (!taken.has(base)) return base;
    let i = 2;
    while (taken.has(`${base}-${i}`)) i += 1;
    return `${base}-${i}`;
  }

  /** @param {{ name?: string, purpose?: string, harness?: string | null, model?: string | null, effort?: string | null, permission?: string | null, template?: string | null }} [input] a template (shared/molly/templates.mjs) fills the name and purpose left out and brings its skills */
  function createBot(
    { name, purpose = '', harness = null, model = null, effort = null, permission = null, template = null } = /** @type {any} */ ({}),
  ) {
    const s = need();
    const from = template ? templateOf(template) : null;
    if (template && !from) throw failure('bad_template', 'No such template.');
    const clean = cleanName(name || from?.name);
    if (from && !purpose) purpose = from.line;
    const chosen = harness || savedHarnessKind(prefs());
    if (typeof chosen !== 'string' || !chosen || chosen === 'auto') throw failure('bad_harness', 'Pick the harness this bot runs on.');
    const slug = freeSlug(clean);
    ensureHome({ fsOps, root, slug, name: clean, id: 'pending' });
    const bot = s.bots.create({
      id: newId ? newId() : require('node:crypto').randomUUID(),
      name: clean,
      slug,
      purpose: cleanPurpose(purpose),
      harness: chosen,
      model: model || null,
      effort: effort || null,
      permission: permission || prefs()?.permission || 'default',
    });
    if (!from) {
      broadcast('molly:changed');
      return bot;
    }
    addTemplateSkills(from.id, folderOf(bot));
    const saved = s.bots.setSettings(bot.id, { template: from.id });
    broadcast('molly:changed');
    return saved;
  }

  /** @type {string | undefined} the harness last picked for the first bot (makeFirst): a later try uses it, never the default */
  let firstHarness;
  /** The first bot for this person, made once, on an open store (firstBot.cjs). @param {string} [harness] */
  const ensureFirst = (s, harness = firstHarness) => ensureFirstBot(s, { createBot, prefs, onError }, harness);

  /** @param {Record<string, any>} [patch] */
  function updateBot(id, patch = {}) {
    const s = need();
    requireBot(id);
    const next = { ...patch };
    if (typeof next.name === 'string') next.name = cleanName(next.name);
    if (typeof next.purpose === 'string') next.purpose = cleanPurpose(next.purpose);
    if ('permission' in next && !['read-only', 'default', 'auto-review', 'full-access'].includes(next.permission))
      throw failure('bad_permission', 'Unknown permission mode.');
    const bot = s.bots.update(id, next);
    broadcast('molly:changed');
    return bot;
  }

  function removeBot(id) {
    const s = need();
    const bot = requireBot(id);
    s.bots.remove(id);
    broadcast('molly:changed');
    return { ...bot, home: botFolder(root, bot.slug) };
  }

  function botOfChat(chatId) {
    const meta = chats.records?.get(chatId)?.meta;
    return isBotMeta(meta) ? botOfMeta(meta) : null;
  }

  /** The block a bot chat's turn starts with, or null for any other chat. */
  function context(chatId) {
    const s = sync();
    if (!s) return null;
    const meta = chats.records?.get(chatId)?.meta;
    if (!isBotMeta(meta)) return null;
    const bot = s.bots.get(botOfMeta(meta));
    if (!bot) return null;
    const mem = getMemory();
    return botBlock({
      name: bot.name,
      purpose: bot.purpose,
      home: botRoleOf(meta) === 'ask' ? '' : folderOf(bot),
      soul: mem.readSoul(bot),
      // a chat answering someone outside is given none of the bot's private memory
      memory: botRoleOf(meta) === 'ask' ? '' : mem.read(bot),
      items: s.items.list(bot.id),
      chatRole: botRoleOf(meta),
      itemNumber: botItemOf(meta),
    });
  }

  const { addItem, updateItem, closeItem, linkItem } = createItemOps({
    need: () => need(),
    requireBot: (id) => requireBot(id),
    botChats,
    broadcast,
  });
  const handed = createHanded({
    need: () => need(),
    sync: () => sync(),
    enabled,
    requireBot: (id) => requireBot(id),
    chats,
    botChats,
    addItem,
    linkItem,
    broadcast,
    newId: makeId,
    onError,
  });

  const permissionOf = (chatId) =>
    chatPermission({ config: chats.records?.get(chatId)?.meta?.config, prefs: prefs(), session: controller?.state?.get?.(chatId) });

  /**
   * Why what chat `from` leaves for the bot's Home Chat would run with less asking than `from` runs with (peerHold.cjs),
   * or null. A bot with no Home Chat yet gets one at its own permission.
   */
  function homeHolds(botId, from) {
    const home = botChats.current(botId, 'home');
    if (home === from) return null;
    return holdReason(permissionOf(from), home ? permissionOf(home) : requireBot(botId).permission);
  }

  /** One tick of the due waits; a wait's chat missing cancels it rather than losing the promise. */
  async function tick() {
    if (ticking || !enabled()) return;
    const s = sync();
    if (!s) return;
    ticking = true;
    try {
      for (const wait of s.waits.due()) {
        const bot = s.bots.get(wait.botId);
        if (!bot || !botChats.isUsable(wait.chatId)) {
          s.waits.settle(wait.id, 'canceled');
          continue;
        }
        try {
          await botChats.tell(wait.chatId, wait.prompt, wait.kind === 'repeat' ? `Scheduled: ${wait.ref}` : 'A wait is due');
          if (wait.kind === 'repeat') s.waits.reschedule(wait.id, rhythms.nextRepeat(wait));
          else s.waits.settle(wait.id, 'fired');
          broadcast('molly:changed');
        } catch {
          const after = s.waits.attempted(wait.id);
          if (after && after.attempts >= 3) s.waits.settle(wait.id, 'canceled');
        }
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    const timer = setInterval(() => void tick().catch(onError), TICK_MS);
    timer.unref?.();
    const stopRhythms = rhythms.start();
    const handedTimer = setInterval(() => void handed.check().catch(onError), TICK_MS);
    handedTimer.unref?.();
    return () => {
      clearInterval(timer);
      clearInterval(handedTimer);
      stopRhythms();
    };
  }

  return {
    /** What a feature composed beside the service (requests from outside, groups) builds on; never reaches a window. */
    internals: Object.freeze({ need: () => need(), sync: () => sync(), requireBot: (id) => requireBot(id), botChats, newId: makeId }),
    sync,
    start,
    tick,
    get enabled() {
      return enabled();
    },
    get store() {
      return store;
    },
    get error() {
      return error;
    },
    clearError() {
      error = null;
    },
    createBot,
    /** Whether the first bot is still to be made: bots are on, the store is open and holds none. */
    needsFirst: () => sync()?.bots.list().length === 0,
    /** Makes the first bot on `harness`, unless one was made meanwhile. @param {string} harness */
    makeFirst(harness) {
      firstHarness = harness;
      const s = sync();
      if (s) ensureFirst(s, harness);
    },
    updateBot,
    removeBot,
    list: () => need().bots.list(),
    bot: (id) => need().bots.get(id),
    botOfChat,
    // the folder a bot chat works in, put back before a send, and the home it always works in
    restoreHome: homes.restoreChat,
    workspaceOf: homes.workspaceOf,
    context,
    // chats
    listChats: (botId) => botChats.list(botId),
    async openChat(botId, role = 'home') {
      const bot = requireBot(botId);
      if (role === 'home') return botChats.ensureHome(bot, { kickoff: true });
      if (role === 'side') return botChats.open(bot, 'side');
      throw failure('bad_role', "A chat is the bot's home or a side chat.");
    },
    // items
    items: (botId, options) => need().items.list(botId, options),
    item: (botId, number) => need().items.get(botId, number),
    addItem,
    updateItem,
    closeItem,
    linkItem,
    itemEvents: (botId, number) => {
      const item = need().items.get(botId, number);
      return item ? need().items.events(item.uid, 40) : [];
    },
    // memory
    memoryFacts: (botId) => getMemory().facts(requireBot(botId)),
    forgetMemory: (botId, fact) => {
      const out = getMemory().forget(requireBot(botId), fact);
      broadcast('molly:changed');
      return out;
    },
    undoMemory: (botId, id) => {
      const bot = requireBot(botId);
      const entry = need().memory.get(botId, id);
      if (entry?.action === 'tidy' && entry.undoneAt !== null) throw failure('already', 'That memory change was already undone.');
      const out = entry?.action === 'tidy' ? rhythms.undoTidy(bot, entry) : getMemory().undo(bot, id);
      broadcast('molly:changed');
      return out;
    },
    updateSoul: (botId, text) => {
      const out = getMemory().writeSoul(requireBot(botId), text);
      broadcast('molly:changed');
      return out;
    },
    // suggestions
    suggest: (botId, text) => {
      const s = need();
      requireBot(botId);
      const clean = cleanLine(text, 240);
      if (!clean) throw failure('bad_suggestion', 'A suggestion needs words.');
      const row = s.suggestions.add({ id: newId ? newId() : require('node:crypto').randomUUID(), botId, text: clean });
      if (row) broadcast('molly:changed');
      return row;
    },
    dismissSuggestion: (botId, id) => {
      const row = need().suggestions.dismiss(botId, id);
      broadcast('molly:changed');
      return row;
    },
    startSuggestion: (botId, id) => {
      const s = need();
      const suggestion = s.suggestions.list(botId, { includeDismissed: true }).find((x) => x.id === id);
      if (!suggestion) throw failure('not_found', 'No such suggestion.');
      const item = addItem(botId, { title: suggestion.text, doneMeans: null, source: 'suggestion' });
      s.suggestions.start(botId, id, item.number);
      broadcast('molly:changed');
      return item;
    },
    waits: (botId) => need().waits.list(botId),
    // background rhythms: pull-request waits, schedules, look around and tidy-up
    watchPr: (botId, chatId, input) => rhythms.watchPr(botId, chatId, input),
    schedule: (botId, chatId, input) => rhythms.schedule(botId, chatId, input),
    runNow: (botId, kind) => rhythms.runNow(botId, kind),
    tidyMemory: (botId, chatId, ops) => rhythms.tidy(botId, chatId, ops),
    runs: (botId) => rhythms.runs(botId),
    handChat: (botId, chatId, input) => handed.hand(botId, chatId, input),
    checkHanded: () => handed.check(),
    checkPrs: () => rhythms.checkPrs(),
    tickRuns: () => rhythms.tickRuns(),
    roleOfChat: (chatId) => botRoleOf(chats.records?.get(chatId)?.meta),
    /** Whether a bot's chats may use one MCP gateway server: only while bots are on and its owner chose that server for it. */
    botUsesServer: (botId, server) => !!sync() && botSettings(store.bots.get(botId)?.settings).tools.includes(server),
    /** Merges a change into one bot's settings, every value checked against its range. */
    setSettings: (botId, patch = {}) => {
      const s = need();
      const bot = requireBot(botId);
      const merged = { ...bot.settings };
      for (const [key, value] of Object.entries(patch))
        merged[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...(merged[key] ?? {}), ...value } : value;
      const saved = s.bots.setSettings(botId, botSettings(merged));
      broadcast('molly:changed');
      return saved;
    },
    homeHolds,
    addWait: (botId, { when, prompt, from = null }) => {
      const s = need();
      requireBot(botId);
      const home = botChats.current(botId, 'home');
      if (!home) throw failure('no_chat', "Open the bot's Home Chat first.");
      // a reminder set in a chat stricter than the Home Chat comes back to that chat instead
      const chatId = from && homeHolds(botId, from) ? from : home;
      const { parseWhen } = require('../../shared/molly/waits.mjs');
      const row = s.waits.add({
        id: newId ? newId() : require('node:crypto').randomUUID(),
        botId,
        chatId,
        kind: 'time',
        prompt: String(prompt ?? '').trim() || 'The wait you set is due.',
        dueAt: parseWhen(when, now()),
      });
      broadcast('molly:changed');
      return row;
    },
    cancelWait: (botId, id) => {
      const s = need();
      const wait = s.waits.get(id);
      if (!wait || wait.botId !== botId) throw failure('not_found', 'No such wait.');
      const row = s.waits.cancel(id);
      broadcast('molly:changed');
      return row;
    },
    /** The whole page: every bot with what it keeps. */
    state() {
      if (!enabled()) return { ok: false, error: { code: 'off', message: 'Bots are off.' } };
      const s = sync();
      if (!s) {
        const code = error?.name === 'StoreNewerError' ? 'newer' : 'damaged';
        return { ok: false, error: { code, message: error?.message ?? 'The bots database could not be opened.' } };
      }
      ensureFirst(s);
      const mem = getMemory();
      return {
        ok: true,
        dir,
        ...pageView({
          store: s,
          fsOps,
          folderOf,
          chatsFor: (id) => botChats.list(id),
          memory: mem,
          waits: s.waits,
          suggestions: s.suggestions,
        }),
      };
    },
  };
}

module.exports = { createMolly, TICK_MS, FIRST, starterSoul };
