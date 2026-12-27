// What the Bots page and sidebar read: each bot with its home, its soul, its settings, its open items (with their links and latest events), its chats (background runs apart), suggestions, waits, runs and memory history. Main builds it; a window never reads a store.

const path = require('node:path');
const { factsOf, loadedMemory } = require('../../shared/molly/memory.mjs');
const { soulDescription } = require('../../shared/molly/soul.mjs');
const { botSettings } = require('../../shared/molly/settings.mjs');
const { BOT_RUN_ROLES } = require('../../shared/molly/chat.mjs');
const { agentProblemOf } = require('./undelivered.cjs');

/** One item as the page shows it, with the tail of its events and its links. */
/** @param {any} store @param {any} item @param {(store: any, botId: string, item: any) => boolean} [cutOffOf] */
function itemView(store, item, cutOffOf = () => false) {
  return {
    ...item,
    cutOff: cutOffOf(store, item.botId, item),
    events: store.items.events(item.uid, 12),
    links: store.items.links(item.uid),
  };
}

/** The events of every item, newest first, for the bot's Activity list. */
function activityOf(store, items) {
  const rows = [];
  for (const item of items) {
    for (const event of store.items.events(item.uid, 6)) rows.push({ ...event, number: item.number, title: item.title });
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, 40);
}

/**
 * @param {{ bot: any, store: any, fsOps: any, folderOf: (bot: any) => string, chatsFor: (botId: string) => any[], memory: any,
 *           waits: any, suggestions: any, homeMoveOf: (bot: any) => object | null, cutOffOf?: (store: any, botId: string, item: any) => boolean }} o
 */
function botView({ bot, store, fsOps, folderOf, chatsFor, memory, waits, suggestions, homeMoveOf, cutOffOf }) {
  const folder = folderOf(bot);
  const all = store.items.list(bot.id, { includeClosed: true });
  const open = all.filter((i) => i.status !== 'done' && i.status !== 'canceled');
  const memoryText = memory.read(bot);
  const loaded = loadedMemory(memoryText);
  const soul = memory.readSoul(bot);
  return {
    ...bot,
    settings: botSettings(bot.settings),
    home: folder,
    folder: path.basename(folder),
    soul,
    soulDescription: soulDescription(soul),
    memoryLines: loaded.text ? loaded.text.split('\n').length : 0,
    memoryOmitted: loaded.omitted,
    memoryFacts: factsOf(memoryText),
    counts: store.items.counts(bot.id),
    items: open.map((i) => itemView(store, i, cutOffOf)),
    closed: all
      .filter((i) => i.status === 'done' || i.status === 'canceled')
      .slice(0, 10)
      .map((i) => itemView(store, i)),
    homeMove: homeMoveOf(bot),
    agentProblem: agentProblemOf(store, bot.id),
    chats: chatsFor(bot.id).filter((c) => !BOT_RUN_ROLES.includes(c.role)),
    activity: activityOf(store, all),
    suggestions: suggestions.list(bot.id),
    waits: waits.list(bot.id, { openOnly: true }),
    memoryHistory: memory.history(bot, 20),
    runs: store.runs.list(bot.id, 10),
    asks: store.asks.list(bot.id, 30).map(({ replyTo: _replyTo, ...ask }) => ask),
  };
}

/** The whole page's data. An empty bots list is a store with no Molly yet. */
/** @param {{ store: any, fsOps: any, folderOf: (bot: any) => string, chatsFor: (botId: string) => any[], memory: any, waits: any, suggestions: any, homeMoveOf: (bot: any) => object | null, cutOffOf?: (store: any, botId: string, item: any) => boolean }} o */
function pageView({ store, fsOps, folderOf, chatsFor, memory, waits, suggestions, homeMoveOf, cutOffOf }) {
  return {
    bots: store.bots
      .list()
      .map((bot) => botView({ bot, store, fsOps, folderOf, chatsFor, memory, waits, suggestions, homeMoveOf, cutOffOf })),
  };
}

module.exports = { botView, pageView, itemView, activityOf };
