// A bot's item operations: open, change, close and link items, each checked against the item rules (shared/molly/items.mjs) and written through the store with the actor who made it. The service hands them its store and broadcast.

const {
  cleanAsk,
  cleanBody,
  cleanLine,
  cleanTitle,
  itemStatus,
  statusProblem,
  DONE_MEANS_MAX,
  COMMENT_MAX,
} = require('../../shared/molly/items.mjs');

const failure = (code, message) => Object.assign(new Error(message), { code });

/** @param {{ need: () => any, requireBot: (id: string) => any, botChats: any, broadcast: (channel: string) => void }} o */
function createItemOps({ need, requireBot, botChats, broadcast }) {
  function addItem(botId, input = {}) {
    const s = need();
    const bot = requireBot(botId);
    const status = input.status ? itemStatus(input.status) : 'working';
    if (!status) throw failure('bad_status', 'Unknown item status.');
    const home = botChats.current(bot.id, 'home');
    const item = s.items.add({
      botId: bot.id,
      chatId: home ?? bot.id,
      source: input.source || 'chat',
      title: cleanTitle(input.title),
      description: cleanBody(input.description),
      doneMeans: cleanLine(input.doneMeans, DONE_MEANS_MAX),
      status,
      ask: cleanAsk(input.ask),
    });
    broadcast('molly:changed');
    return item;
  }

  function updateItem(botId, number, patch = {}, { actor = 'owner' } = {}) {
    const s = need();
    requireBot(botId);
    const item = s.items.get(botId, number);
    if (!item) throw failure('not_found', `No item #${number}.`);
    if (patch.status && statusProblem(item.status, itemStatus(patch.status)))
      throw failure('bad_status', statusProblem(item.status, itemStatus(patch.status)));
    const next = {};
    if (patch.status) next.status = itemStatus(patch.status);
    if ('comment' in patch) next.comment = cleanLine(patch.comment, COMMENT_MAX);
    if ('note' in patch) next.note = cleanLine(patch.note, 400);
    if ('ask' in patch) next.ask = cleanAsk(patch.ask);
    if ('snoozedUntil' in patch) next.snoozedUntil = Number.isFinite(patch.snoozedUntil) ? patch.snoozedUntil : null;
    const saved = s.items.update(botId, number, next, {
      actor,
      expectedVersion: Number.isSafeInteger(patch.expectedVersion) ? patch.expectedVersion : null,
    });
    broadcast('molly:changed');
    return saved;
  }

  function closeItem(botId, number, { note = null, status = 'done', actor = 'owner' } = {}) {
    const s = need();
    requireBot(botId);
    const item = s.items.get(botId, number);
    if (!item) throw failure('not_found', `No item #${number}.`);
    const problem = statusProblem(item.status, itemStatus(status));
    if (problem) throw failure('bad_status', problem);
    const saved = s.items.close(botId, number, { note: cleanLine(note, 400), status, actor });
    broadcast('molly:changed');
    return saved;
  }

  function linkItem(botId, number, kind, ref) {
    const s = need();
    requireBot(botId);
    if (!['session', 'pr', 'url', 'file', 'automation'].includes(kind)) throw failure('bad_link', 'Unknown link kind.');
    if (typeof ref !== 'string' || !ref.trim()) throw failure('bad_link', 'A link needs its reference.');
    const saved = s.items.link(botId, number, kind, ref.trim());
    // a worker linked to planned work has started it
    if (kind === 'session' && saved.status === 'planned') return updateItem(botId, number, { status: 'working' }, { actor: 'mopilot' });
    broadcast('molly:changed');
    return saved;
  }

  return { addItem, updateItem, closeItem, linkItem };
}

module.exports = { createItemOps };
