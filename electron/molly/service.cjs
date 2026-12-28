// Molly's service: opens the store behind the flag, keeps Molly herself, and is the one place the page, the tools and the turn context read bots, items, waits, suggestions and memory through. No Electron imports; every side effect is injected.

const { botBlock } = require('../../shared/molly/context.mjs');
const { isBotMeta, botOfMeta, botRoleOf, botItemOf } = require('../../shared/molly/chat.mjs');
const { starterSoul } = require('../../shared/molly/soul.mjs');
const { createBotHomes } = require('./homeRestore.cjs');
const { createBotRecords } = require('./botRecords.cjs');
const { createBotChats } = require('./chats.cjs');
const { holdReason, chatPermission } = require('../session/peerHold.cjs');
const { createHolder } = require('./holdOpen.cjs');
const { createBotMemory } = require('./memory.cjs');
const { pageView } = require('./view.cjs');
const { createRhythms } = require('./rhythms.cjs');
const { createItemOps } = require('./itemOps.cjs');
const { createHanded } = require('./handed.cjs');
const { botSettings } = require('../../shared/molly/settings.mjs');
const { FIRST, ensureFirstBot, firstIsDue } = require('./firstBot.cjs');
const { createHomeMove } = require('./homeMove.cjs');
const { createAgentPick } = require('./agentPick.cjs');
const { clearAgentProblem } = require('./undelivered.cjs');
const { createWaitOps } = require('./waitOps.cjs');
const { createSuggestionOps } = require('./suggestionOps.cjs');
const { itemInThread } = require('./scope.cjs');
const { createDueWaits } = require('./dueWaits.cjs');
const { unusable } = require('./damaged.cjs');
const { checkLink } = require('./linkCheck.cjs');
const { createCutOff } = require('./cutOff.cjs');
const { createTurnsNow } = require('./turnsNow.cjs');
const { createOwnerSays } = require('./ownerSays.cjs');
const { workerParts } = require('./workers.cjs');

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
 * @param {(chatId: string) => Promise<unknown>} [o.stopChat] the app's own stop for a running chat
 * @param {(chatId: string, to: { harness: string, model: string | null, effort: string | null }) => Promise<unknown>} [o.moveHome] records the harness a chat's next message moves it to (the app's own in-place switch)
 * @param {(kind: string) => string} [o.agentName] an agent as the app names it
 * @param {() => Promise<string>} [o.pickAgent] the agent a bot nobody named one for gets now
 * @param {(kind: string) => Promise<boolean>} [o.agentRuns] whether an agent can run here now
 * @param {(chatId: string) => boolean} [o.running] whether a chat of this Mac is in a turn
 * @param {() => boolean} [o.ending] whether the app is quitting: what stops then was cut off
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
  moveHome = undefined,
  stopChat = undefined,
  agentName = undefined,
  pickAgent,
  agentRuns,
  running = undefined,
  ending = () => false,
}) {
  /** @type {any} */
  let store = null;
  /** @type {Error | null} */
  let error = null;
  /** @type {any} */
  let memory = null;
  const turns = createTurnsNow({ store: () => store, running: (id) => (running ?? botChats.working)(id), ending });
  const holder = createHolder({
    enabled,
    close: () => {
      if (store) turns.leave(store);
      store?.close();
      store = null;
      memory = null;
    },
  });
  const homes = createBotHomes({ fsOps, root, store: () => store, onError, chats, bots: (id) => sync()?.bots.get(id) ?? null });
  const { folderOf } = homes;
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
    settleAgent: (bot) => agentPick.settle(bot),
  });
  const homeMove = createHomeMove({ need: () => need(), requireBot: (id) => requireBot(id), botChats, moveHome, agentName, broadcast });
  const getMemory = () => (memory ??= createBotMemory({ store, fsOps, folderOf, now }));
  const makeId = () => (newId ? newId() : require('node:crypto').randomUUID());
  const { createBot, updateBot, removeBot } = createBotRecords({
    need: () => need(),
    requireBot: (id) => requireBot(id),
    botChats,
    homes,
    fsOps,
    root,
    prefs,
    newId: makeId,
    now,
    stopChat,
    broadcast,
    onError,
  });
  const agentPick = createAgentPick({ need: () => need(), update: updateBot, pickAgent, agentRuns, onError });
  const rhythms = createRhythms({
    need: () => need(),
    sync: () => sync(),
    hold: holder.hold,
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
    ending,
  });

  /** Opens or closes the store to follow the flag; a damaged store stays reported until acknowledged. */
  function sync() {
    if (!enabled()) {
      if (store) holder.release();
      return null;
    }
    holder.keep();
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
    if (!s) {
      const why = error ? unusable(error) : { code: 'off', message: 'Bots are off.' };
      throw failure(why.code, why.message);
    }
    return s;
  }

  function requireBot(id) {
    const bot = need().bots.get(id);
    if (!bot) throw failure('not_found', 'No such bot.');
    return bot;
  }

  /** @type {string | undefined} the harness last picked for the first bot (makeFirst): a later try uses it, never the default */
  let firstHarness;
  /** The first bot for this person, made once, on an open store (firstBot.cjs). @param {string} [harness] */
  const ensureFirst = (s, harness = firstHarness) =>
    ensureFirstBot(s, { createBot: (input) => agentPick.note(createBot(input)), prefs, onError }, harness);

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

  const cutOff = createCutOff({
    need: () => need(),
    sync: () => sync(),
    enabled,
    botChats,
    updateItem,
    lastRunning: (s) => turns.take(s),
    broadcast,
    onError,
  });
  const recoverCutOff = () => void holder.hold(async () => cutOff.recover()).catch(onError);
  const parts = workerParts({ enabled, chats, linkItem, homeOf: folderOf, requireBot, setSettings, fsOps });
  const ownerSays = createOwnerSays({
    words: parts.noteWords,
    need: () => need(),
    requireBot: (id) => requireBot(id),
    botChats,
    addItem,
    updateItem,
    isCutOff: cutOff.isCutOff,
    broadcast,
  });
  const suggestions = createSuggestionOps({
    need: () => need(),
    requireBot: (id) => requireBot(id),
    addItem,
    begin: ownerSays.begin,
    broadcast,
    newId: makeId,
  });

  /** Merges a change into one bot's settings, every value checked against its range. */
  function setSettings(botId, patch = {}) {
    const s = need();
    const bot = requireBot(botId);
    const merged = { ...bot.settings };
    for (const [key, value] of Object.entries(patch))
      merged[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...(merged[key] ?? {}), ...value } : value;
    const saved = s.bots.setSettings(botId, botSettings(merged));
    broadcast('molly:changed');
    return saved;
  }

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

  const dueWaits = createDueWaits({ enabled, sync, botChats, rhythms, broadcast, now });
  const tick = () => dueWaits.tick();
  const waitOps = createWaitOps({
    need: () => need(),
    requireBot: (id) => requireBot(id),
    botChats,
    homeHolds,
    newId: makeId,
    now,
    deliver: () => void holder.hold(tick).catch(onError),
    broadcast,
  });

  function start() {
    const timer = setInterval(() => void holder.hold(tick).catch(onError), TICK_MS);
    timer.unref?.();
    // workers the last quit cut off are put under Needs you, once, as the app opens
    queueMicrotask(recoverCutOff);
    const stopRhythms = rhythms.start();
    const handedTimer = setInterval(() => void holder.hold(handed.check).catch(onError), TICK_MS);
    handedTimer.unref?.();
    return () => {
      clearInterval(timer);
      clearInterval(handedTimer);
      stopRhythms();
    };
  }

  return {
    /** What a feature composed beside the service (requests from outside, groups) builds on; never reaches a window. */
    internals: Object.freeze({ need, sync, hold: holder.hold, requireBot, botChats, newId: makeId }),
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
    /** Whether the first bot is still to be made: bots are on, the store is open, holds none and never held one. */
    needsFirst: () => {
      const s = sync();
      return !!s && firstIsDue(s);
    },
    /** Makes the first bot on `harness`, unless one was made meanwhile. @param {string} harness */
    makeFirst(harness) {
      firstHarness = harness;
      const s = sync();
      if (s) ensureFirst(s, harness);
    },
    updateBot,
    /** After a bot's agent changed: its Home Chat moves at its next message, or the page says why it cannot. */
    followHarness: (botId) => homeMove.follow(botId),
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
    /** Throws when what an agent wants to link to an item is not real (linkCheck.cjs). */
    checkLink: (botId, kind, ref) => checkLink({ kind, ref: String(ref ?? '').trim(), botId, chats, waits: need().waits }),
    itemInThread: (chatId, item) => itemInThread(need(), chatId, item),
    /** What the owner says on an item, and an item they open by hand: the bot is told in its Home Chat (ownerSays.cjs). */
    ownerSays: (botId, number, text) => ownerSays.say(botId, number, text),
    ownerOpens: (botId, input) => ownerSays.open(botId, input),
    /** Sends the workers of a cut-off item on in their own chats. */
    continueItem: (botId, number) => cutOff.resume(botId, number),
    itemEvents: (botId, number) => {
      const item = need().items.get(botId, number);
      return item ? need().items.events(item.uid, 40) : [];
    },
    // memory
    memoryFacts: (botId) => getMemory().facts(requireBot(botId)),
    /** Remembers one fact for a bot (the app writes the line), recorded in History. */
    rememberMemory: (botId, fact) => {
      const out = getMemory().add(requireBot(botId), fact);
      if (out.added) broadcast('molly:changed');
      return out;
    },
    /**
     * A chat's turn changed, or what it waits on its owner for: what runs is remembered, so a quit can say which workers it cut
     * off, a room says what its member is doing, and the pages say which of a bot's chats needs its owner.
     */
    turnChanged: (chatId) => {
      turns.turn(chatId);
      const bot = store && enabled() ? botOfChat(chatId) : null;
      if (!bot) return;
      const needs = botChats.needsChanged(chatId);
      if (needs || botRoleOf(chats.records.get(chatId).meta) === 'group') broadcast('molly:changed');
    },
    /** Workers the last quit cut off go under Needs you: as the app opens, and when Bots are turned on later. */
    recoverCutOff,
    // a background run's turn is failing, was stopped for an approval, or lost its agent
    ...rhythms.runEvents,
    /**
     * A turn of a bot chat ended: pages read again when a background run ended with it, the bot edited its files, its Home
     * Chat has switched agent, or its agent finished a turn after it was signed out or out of usage.
     */
    turnEnded: (chatId, { completed = false } = {}) => {
      const bot = botOfChat(chatId);
      const s = bot ? sync() : null;
      const found = s?.bots.get(bot);
      if (!found) return;
      const well = completed && homeMove.runsOn(chatId, found) && clearAgentProblem(s, found.id);
      const ran = rhythms.turnEnded(chatId, completed);
      if ([ran, homeMove.settle(found), getMemory().refresh(found), well].includes(true)) broadcast('molly:changed');
    },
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
    ...suggestions,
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
    setSettings,
    ...parts,
    homeHolds,
    ...waitOps,
    /** The whole page: every bot with what it keeps. */
    state() {
      if (!enabled()) return { ok: false, error: { code: 'off', message: 'Bots are off.' } };
      const s = sync();
      if (!s) return { ok: false, error: unusable(error) };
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
          homeMoveOf: homeMove.view,
          cutOffOf: cutOff.isCutOff,
          goneOf: (chatId) => !chats.records?.has(chatId) || !!chats.isDeleted?.(chatId),
        }),
      };
    },
  };
}

module.exports = { createMolly, TICK_MS, FIRST, starterSoul };
