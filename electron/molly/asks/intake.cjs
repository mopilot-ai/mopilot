// Requests from outside, from read to answer (and the notices a bot's event automations wait for): each source is read on a timer from where it last stopped; a message that addresses a bot ("/molly ...") passes the gate in code (shared/molly/asks.mjs) before any model sees it; an allowed one starts or continues the conversation chat for its thread, at Ask at most; someone not on the list is held for the owner to allow or ignore. The bot answers with bot_reply, which posts in that thread as it, marked as a bot's. No Electron imports.

const { addressedTo, askPermission, askPrompt, decideAsk } = require('../../../shared/molly/asks.mjs');
const { botSettings } = require('../../../shared/molly/settings.mjs');
const { matching, eventPrompt } = require('../../../shared/molly/events.mjs');

/** How often each source is read. */
const ASK_POLL_MS = 120_000;
/** How many notices the intake remembers having handled, so one seen twice wakes nobody twice. */
const SEEN_KEEP = 500;
/** The longest reply a bot may post. */
const REPLY_MAX = 6000;

const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ need: () => any, sync: () => any, hold: (work: () => Promise<any>) => Promise<any>, enabled: () => boolean, requireBot: (id: string) => any, botChats: any,
 *           setSettings: (botId: string, patch: object) => any, broadcast: (channel: string) => void, newId: () => string,
 *           onError: (e: Error) => void, sources: Record<string, any>, sourceOn?: (name: string) => boolean }} o the sources (`read` for one
 *           read on a timer, or messages pushed as they come, with `push`) and whether each is turned on
 */
function createAskIntake({
  need,
  sync,
  hold,
  enabled,
  requireBot,
  botChats,
  setSettings,
  broadcast,
  newId,
  onError,
  sources,
  sourceOn = () => true,
}) {
  let polling = false;
  const listening = (s) => s.bots.list().filter((b) => !b.paused && botSettings(b.settings).asks.mode !== 'off');
  /** Bots with event automations ("when a review is asked of you, ..."), which a source is read for too. */
  const watching = (s) => s.bots.list().filter((b) => !b.paused && Array.isArray(b.settings?.events) && b.settings.events.length > 0);

  /** Each notice wakes the bots whose automations it matches, once; the ones handled are kept in the store. */
  async function notice(s, n) {
    const seen = JSON.parse(s.setting.get('asks:notices') ?? '[]');
    if (seen.includes(n.id)) return 0;
    let woke = 0;
    for (const bot of watching(s)) {
      // words from outside never wake a chat that acts without asking: at Full access an automation waits for the owner to lower it
      if (bot.permission === 'full-access') continue;
      for (const automation of matching(bot.settings.events, n)) {
        const { chatId } = await botChats.ensureHome(bot);
        await botChats.tell(chatId, eventPrompt(automation, n), `${n.source}: ${n.event}`);
        woke += 1;
      }
    }
    s.setting.set('asks:notices', JSON.stringify([...seen, n.id].slice(-SEEN_KEEP)));
    return woke;
  }

  /** The conversation for a request's thread: the chat already answering it, or a new one at Ask at most. */
  async function converse(s, ask) {
    const bot = requireBot(ask.botId);
    const existing = s.asks.threadChat(bot.id, ask.source, ask.threadKey);
    const chatId =
      existing && botChats.isUsable(existing) && botChats.isApart(existing)
        ? existing
        : (await botChats.open(bot, 'ask', null, { permission: askPermission(bot.permission, botSettings(bot.settings).asks.fullAccess) }))
            .chatId;
    s.asks.setStatus(ask.id, 'accepted', chatId);
    await botChats.tell(
      chatId,
      askPrompt({
        source: ask.source,
        actor: ask.actor,
        actorName: ask.actorName,
        threadUrl: ask.threadUrl,
        words: ask.text,
        isOwner: ask.replyTo.isOwner === true,
      }),
      `Asked on ${ask.source}`,
    );
    broadcast('molly:changed');
    return s.asks.get(ask.id);
  }

  /** One message from a source: recorded once per bot it addresses, then answered, recorded only, or held. */
  async function take(s, source, event) {
    // a message to one bot's own app (Slack) names its bot; elsewhere the words do
    const hit = event.botId
      ? ((bot) =>
          bot
            ? {
                bot,
                words: String(event.text ?? '')
                  .replace(/<@[A-Z0-9]+>/g, '')
                  .trim(),
              }
            : null)(listening(s).find((b) => b.id === event.botId))
      : addressedTo(event.text, listening(s));
    if (!hit || !hit.words) return null;
    const bot = /** @type {any} */ (hit.bot);
    const asks = botSettings(bot.settings).asks;
    const status = decideAsk({
      mode: asks.mode,
      isOwner: event.isOwner === true,
      isBot: event.isBot === true,
      actor: event.actor,
      list: asks[source],
    });
    if (!status) return null;
    const ask = s.asks.add({
      id: newId(),
      botId: bot.id,
      source,
      externalId: event.externalId,
      threadKey: event.threadKey,
      threadUrl: event.threadUrl ?? null,
      actor: event.actor,
      actorName: event.actorName ?? null,
      text: hit.words,
      replyTo: { ...event.replyTo, isOwner: event.isOwner === true },
      status: status === 'accepted' ? 'held' : status,
    });
    if (!ask) return null;
    broadcast('molly:changed');
    return status === 'accepted' ? converse(s, ask) : ask;
  }

  /** Reads each source once (only while some bot listens), from where it last stopped. */
  async function poll() {
    if (polling || !enabled()) return;
    const s = sync();
    if (!s || (listening(s).length === 0 && watching(s).length === 0)) return;
    polling = true;
    try {
      for (const [name, source] of Object.entries(sources)) {
        if (typeof source.read !== 'function' || !sourceOn(name)) continue;
        const key = `asks:cursor:${name}`;
        let read;
        try {
          read = await source.read(JSON.parse(s.setting.get(key) ?? 'null'));
          s.setting.set(`asks:error:${name}`, '');
        } catch (error) {
          s.setting.set(`asks:error:${name}`, error.message);
          continue;
        }
        for (const event of read.events) await take(s, name, event).catch(onError);
        const handled = [];
        for (const n of read.notices ?? []) await notice(s, n).then(() => handled.push(n), onError);
        // a source that hands its notices out until told (the webhooks) is told which reached the bots
        if (handled.length && typeof source.done === 'function') await source.done(handled).catch(onError);
        s.setting.set(key, JSON.stringify(read.cursor));
      }
    } finally {
      polling = false;
    }
  }

  /** One message a live source received (a Slack event), taken at once. */
  async function push(name, event) {
    if (!enabled() || !sourceOn(name)) return null;
    const s = sync();
    if (!s) return null;
    return take(s, name, event);
  }

  /** The owner allows a held request's sender: they join the bot's Who can ask, and the request is answered (or recorded). */
  async function allow(botId, askId) {
    const s = need();
    const bot = requireBot(botId);
    const ask = s.asks.get(askId);
    if (!ask || ask.botId !== botId || ask.status !== 'held') throw failure('not_found', 'No such request waiting for you.');
    const asks = botSettings(bot.settings).asks;
    setSettings(botId, { asks: { [ask.source]: [...asks[ask.source], ask.actor] } });
    if (asks.mode === 'on') return converse(s, ask);
    const out = s.asks.setStatus(askId, 'observed');
    broadcast('molly:changed');
    return out;
  }

  function ignore(botId, askId) {
    const s = need();
    const ask = s.asks.get(askId);
    if (!ask || ask.botId !== botId || ask.status !== 'held') throw failure('not_found', 'No such request waiting for you.');
    const out = s.asks.setStatus(askId, 'refused');
    broadcast('molly:changed');
    return out;
  }

  /** Posts the bot's answer in the thread its conversation chat answers, marked as a bot's. */
  async function reply(botId, chatId, text) {
    const s = need();
    const bot = requireBot(botId);
    const ask = s.asks.latestFor(chatId);
    if (!ask || ask.botId !== botId) throw failure('no_thread', 'This chat answers no request from outside.');
    const words = String(text ?? '').trim();
    if (!words) throw failure('bad_reply', 'A reply needs words.');
    const source = sources[ask.source];
    if (!source) throw failure('no_source', `Replies to ${ask.source} are not available here.`);
    // a source where the bot posts as its own app (Slack) needs no mark; elsewhere the post is the owner's account
    const signed = source.postsAsBot
      ? words.slice(0, REPLY_MAX)
      : `${words.slice(0, REPLY_MAX)}\n\n— ${bot.name}, a MoPilot bot answering for its owner`;
    return { ...(await source.reply(ask, signed)), source: ask.source, thread: ask.threadUrl };
  }

  /** What each source last said: its error, or nothing when its last read worked. */
  const sourceErrors = () => {
    const s = sync();
    if (!s) return {};
    return Object.fromEntries(Object.keys(sources).map((name) => [name, s.setting.get(`asks:error:${name}`) || null]));
  };

  function start() {
    const timer = setInterval(() => void hold(poll).catch(onError), ASK_POLL_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  return { poll, take, notice, push, allow, ignore, reply, sourceErrors, start, list: (botId) => need().asks.list(botId) };
}

module.exports = { createAskIntake, ASK_POLL_MS, REPLY_MAX };
