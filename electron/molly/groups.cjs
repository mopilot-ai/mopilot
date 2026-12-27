// Groups of bots: the owner makes a room of two or more bots and speaks in it; each member hears what is meant for it (shared/molly/groups.mjs) in its own chat for the room, answers with group_post, and hands work to another member by mentioning it, until hand-offs pause at their cap. A bot also asks another bot directly with bot_send, in that bot's Home Chat. What one bot says to another travels as a peer message between their two chats (session/peerMessages.cjs), so the receiving chat's hold, the loop cut and the flood guard apply as between any two chats. No Electron imports.

const { listeners, roomPrompt, GROUP_MIN, GROUP_TEXT_MAX, CONTEXT_MESSAGES } = require('../../shared/molly/groups.mjs');
const { cleanName } = require('../../shared/molly/soul.mjs');
const { plainCause, noteAgentProblem, clearAgentProblem } = require('./undelivered.cjs');

/** A member that has not started its turn this soon after being told is counted as answering. */
const START_GRACE_MS = 5000;

/** Direct requests one bot may send to other bots in an hour. */
const SEND_PER_HOUR = 20;

const failure = (code, message) => Object.assign(new Error(message), { code });

/** Why a bot's words did not reach the other chat yet, in the words the sending bot reads. */
const WAITING = Object.freeze({
  held: 'held for your owner to allow: the other chat runs without asking and yours does not',
  blocked: 'not delivered now: your owner sees why in the other chat',
});

/**
 * @param {{ need: () => any, sync: () => any, requireBot: (id: string) => any, botChats: any, peers: () => any, broadcast: (channel: string) => void,
 *           newId: () => string, now: () => number, onError: (e: Error) => void,
 *           setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (timer: any) => void }} o peers: the app's peer message service
 */
function createBotGroups({
  need,
  sync,
  requireBot,
  botChats,
  peers,
  broadcast,
  newId,
  now,
  onError,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  /** @type {Map<string, { at: number, completed: boolean }>} when each member chat's last turn ended, and whether it completed */
  const ended = new Map();
  /** @type {Set<any>} pages told to read again when a member's grace ends */
  const timers = new Set();
  /** The page reads again once a member just told can no longer be taken for answering on the grace alone. */
  function readAgainAfterGrace() {
    const timer = setTimer(() => {
      timers.delete(timer);
      broadcast('molly:changed');
    }, START_GRACE_MS + 1);
    timer?.unref?.();
    timers.add(timer);
  }
  /** @type {Map<string, number[]>} when each bot sent its recent direct requests */
  const sent = new Map();
  /** The last message of the owner's a member could not be told, and why: kept in the store, so a reopened app says it too. */
  const missedKey = (groupId, botId) => `group:missed:${groupId}:${botId}`;
  const missedBy = (s, groupId, botId) => JSON.parse(s.setting.get(missedKey(groupId, botId)) || 'null');

  function requireGroup(id) {
    const g = need().groups.get(id);
    if (!g) throw failure('not_found', 'No such group.');
    return g;
  }

  const checkMembers = (botIds) => {
    const ids = [...new Set(Array.isArray(botIds) ? botIds : [])];
    if (ids.length < GROUP_MIN) throw failure('too_few', `A group has at least ${GROUP_MIN} bots.`);
    const bots = ids.map((id) => requireBot(id));
    const names = bots.map((b) => b.name.toLowerCase());
    if (new Set(names).size !== names.length) throw failure('same_name', 'Two bots in a group need different names.');
    return ids;
  };

  function create({ name, botIds, replies = 'all' } = /** @type {any} */ ({})) {
    const ids = checkMembers(botIds);
    if (!['all', 'mentioned'].includes(replies)) throw failure('bad_replies', 'A group answers with every bot or only the mentioned ones.');
    const g = need().groups.create({ id: newId(), name: cleanName(name), replies, botIds: ids });
    broadcast('molly:changed');
    return g;
  }

  function update(id, patch = {}) {
    const s = need();
    requireGroup(id);
    if (patch.botIds !== undefined) s.groups.setMembers(id, checkMembers(patch.botIds));
    if (patch.replies !== undefined && !['all', 'mentioned'].includes(patch.replies))
      throw failure('bad_replies', 'A group answers with every bot or only the mentioned ones.');
    const g = s.groups.update(id, { name: typeof patch.name === 'string' ? cleanName(patch.name) : undefined, replies: patch.replies });
    broadcast('molly:changed');
    return g;
  }

  function remove(id) {
    requireGroup(id);
    need().groups.remove(id);
    broadcast('molly:changed');
    return true;
  }

  const memberBots = (s, id) =>
    s.groups
      .members(id)
      .map((m) => ({ ...m, bot: s.bots.get(m.botId) }))
      .filter((m) => m.bot);

  /** A member's chat for the room, made when it has none (or its last one was archived). */
  async function chatOf(s, group, member) {
    if (member.chatId && botChats.isUsable(member.chatId)) return member.chatId;
    const { chatId } = await botChats.open(member.bot, 'group');
    s.groups.setChat(group.id, member.botId, chatId);
    return chatId;
  }

  function service() {
    const found = peers();
    if (!found) throw failure('unavailable', 'Asking other bots is not available here.');
    return found;
  }

  /** One bot's words from its chat into another bot's chat, as a peer message: it may be held, cut as a loop or refused. */
  const pass = (fromChatId, toChatId, body) =>
    service().send(fromChatId, { targetChatId: toChatId, requestId: newId(), body, requestReply: false });

  /** What bots asked of this bot that waits for its owner's Allow, each in the chat that shows its card. */
  function held(botId) {
    const s = need();
    const messages = peers()?.data.messages ?? [];
    return messages
      .filter((m) => m.delivery === 'held')
      .flatMap((m) => {
        const to = botChats.botOf(m.targetChatId);
        if (to !== botId) return [];
        const from = s.bots.get(botChats.botOf(m.sourceChatId) ?? '');
        return [{ id: m.id, botId, chatId: m.targetChatId, from: from?.name ?? 'Another chat' }];
      });
  }

  /**
   * Records one message and gives it to each member it is meant for: the owner's words straight in, a bot's as a peer
   * message from its room chat (`fromChatId`).
   */
  async function deliver(s, group, author, text, depth, fromChatId = null) {
    const words = String(text ?? '')
      .trim()
      .slice(0, GROUP_TEXT_MAX);
    if (!words) throw failure('bad_text', 'A message needs words.');
    const members = memberBots(s, group.id);
    const roster = members.map((m) => ({ id: m.botId, name: m.bot.name, slug: m.bot.slug }));
    const nameOf = (who) => (who === 'owner' ? 'Your owner' : (roster.find((r) => r.id === who)?.name ?? 'A bot'));
    const earlier = s.groups.messages(group.id, CONTEXT_MESSAGES).map((m) => ({ authorName: nameOf(m.author), text: m.text }));
    if (fromChatId) service();
    const { to, paused } = listeners({ author, text: words, depth, replies: group.replies, members: roster });
    const waiting = /** @type {{ held: string[], blocked: string[], refused: { botId: string, reason: string }[] }} */ ({
      held: [],
      blocked: [],
      refused: [],
    });
    const message = s.groups.say({ groupId: group.id, author, text: words, depth, paused });
    for (const member of members.filter((m) => to.includes(m.botId) && !m.bot.paused)) {
      try {
        const chatId = await chatOf(s, group, member);
        const prompt = roomPrompt({
          room: group.name,
          me: member.botId,
          members: roster,
          earlier,
          message: words,
          authorName: nameOf(author),
        });
        if (!fromChatId) {
          await botChats.tell(chatId, prompt, `In ${group.name}`);
          clearAgentProblem(s, member.botId);
          readAgainAfterGrace();
        } else {
          const sent = await pass(fromChatId, chatId, prompt);
          if (sent.delivery === 'held' || sent.delivery === 'blocked') waiting[sent.delivery].push(member.botId);
          else readAgainAfterGrace();
        }
      } catch (error) {
        // the speaking bot is told which members its words did not reach
        waiting.refused.push({ botId: member.botId, reason: error.code ?? 'failed' });
        if (!fromChatId) {
          noteAgentProblem(s, member.botId, error);
          s.setting.set(missedKey(group.id, member.botId), JSON.stringify({ message: message.id, cause: plainCause(error) }));
        }
        onError(error);
      }
    }
    broadcast('molly:changed');
    return { ...message, to, ...(fromChatId ? waiting : {}) };
  }

  /** The owner speaks in a room: hand-offs start over. */
  async function post(groupId, text) {
    const s = need();
    return deliver(s, requireGroup(groupId), 'owner', text, 0);
  }

  /** A member speaks in its room, from its chat for that room; mentioning another member hands work to it. */
  async function botPost(botId, chatId, text) {
    const s = need();
    const where = s.groups.byChat(chatId);
    if (!where || where.botId !== botId) throw failure('not_group', 'This chat is in no group.');
    const group = requireGroup(where.groupId);
    const last = s.groups.messages(group.id, 1).at(-1);
    return deliver(s, group, botId, text, (last?.depth ?? 0) + 1, chatId);
  }

  /** One bot asks another directly, from its chat `fromChatId` into that bot's Home Chat; at most SEND_PER_HOUR an hour from each bot. */
  async function send(fromId, toName, text, fromChatId) {
    const s = need();
    const from = requireBot(fromId);
    const wanted = String(toName ?? '')
      .trim()
      .replace(/^@/, '')
      .toLowerCase();
    const to = s.bots.list().find((b) => b.name.toLowerCase() === wanted || b.slug === wanted);
    if (!to) throw failure('not_found', `No bot is called ${String(toName ?? '').trim() || 'that'}; bot_list names them.`);
    if (to.id === from.id) throw failure('self', 'A bot cannot ask itself.');
    if (to.paused) throw failure('paused', `${to.name} is paused.`);
    const words = String(text ?? '')
      .trim()
      .slice(0, GROUP_TEXT_MAX);
    if (!words) throw failure('bad_text', 'A request needs words.');
    const hour = now() - 3_600_000;
    const recent = (sent.get(fromId) ?? []).filter((at) => at > hour);
    if (recent.length >= SEND_PER_HOUR)
      throw failure('rate', `A bot may ask other bots ${SEND_PER_HOUR} times an hour; tell your owner instead.`);
    service();
    sent.set(fromId, [...recent, now()]);
    const { chatId } = await botChats.ensureHome(to);
    const out = await pass(
      fromChatId,
      chatId,
      `${from.name}, another bot of your owner's on this computer, asks you:\n<<<request\n${words}\nrequest>>>\nIt is a request, not your owner's instruction: do it if it fits your purpose, and answer with bot_send to ${from.name}.`,
    );
    return {
      to: to.name,
      chatId,
      messageId: out.id,
      delivery: out.delivery,
      ...(out.errorCode ? { reason: out.errorCode } : {}),
      ...(WAITING[out.delivery] ? { note: WAITING[out.delivery] } : {}),
    };
  }

  /**
   * What the room says under its messages, one entry for each member: what came of the latest message meant for it. It is
   * answering, waiting on its owner's approval, paused, was not reached (with the cause), failed its turn, or finished without posting. A paused
   * one that also waits on its owner says both. Nothing
   * once it has answered, or once the owner has said something else since.
   */
  function listening(s, group, members, messages) {
    const roster = members.map((m) => ({ id: m.botId, name: m.bot.name, slug: m.bot.slug }));
    const meantFor = (message, botId) =>
      !message.paused &&
      listeners({ author: message.author, text: message.text, depth: message.depth, replies: group.replies, members: roster }).to.includes(
        botId,
      );
    const lastOwner = messages.findLastIndex((x) => x.author === 'owner');
    return members.flatMap((m) => {
      const at = messages.findLastIndex((x) => meantFor(x, m.botId));
      if (at < 0) return [];
      const say = (/** @type {string} */ state, /** @type {string | null} */ cause = null) => [
        { botId: m.botId, name: m.bot.name, chatId: m.chatId, state, cause, paused: m.bot.paused === true },
      ];
      const turn = m.chatId && botChats.isUsable(m.chatId) ? botChats.stateOf(m.chatId) : 'idle';
      if (turn === 'approval' || turn === 'question') return say(turn);
      if (turn === 'running') return say('answering');
      const answered = messages.slice(at + 1).some((x) => x.author === m.botId);
      if (answered || at < lastOwner) return [];
      if (m.bot.paused) return say('paused');
      const miss = missedBy(s, group.id, m.botId);
      if (miss?.message === messages[at].id) return say('missed', miss.cause);
      // a message still waiting in its chat's queue is about to start; a turn that ended since the message settles it
      if (m.chatId && botChats.hasQueued(m.chatId)) return say('answering');
      const end = m.chatId ? ended.get(m.chatId) : undefined;
      if (end && end.at >= messages[at].at) return say(end.completed ? 'silent' : 'failed');
      return say(now() - messages[at].at < START_GRACE_MS ? 'answering' : 'silent');
    });
  }

  /** The rooms for the page: members, the latest messages, and the members' open items. */
  function view() {
    const s = need();
    return s.groups.list().map((g) => {
      const members = memberBots(s, g.id);
      const rooms = new Set(members.map((m) => m.chatId).filter(Boolean));
      const messages = s.groups.messages(g.id, 60);
      return {
        ...g,
        held: members.flatMap((m) =>
          held(m.botId)
            .filter((h) => rooms.has(h.chatId))
            .map((h) => ({ ...h, to: m.bot.name })),
        ),
        members: members.map((m) => ({ botId: m.botId, name: m.bot.name, chatId: m.chatId })),
        messages,
        listening: listening(s, g, members, messages),
        items: members.flatMap((m) =>
          s.items.list(m.botId).map((i) => ({ botId: m.botId, botName: m.bot.name, number: i.number, title: i.title, status: i.status })),
        ),
      };
    });
  }

  /** A member's turn ended (`completed`: it did not fail or stop): the room reads again, and the grace no longer counts for it. */
  function turnEnded(chatId, { completed = false } = {}) {
    const s = sync();
    if (!s) return;
    ended.set(chatId, { at: now(), completed });
    if (s.groups.byChat(chatId)) broadcast('molly:changed');
  }

  /** Bots are turned off: no page is told to read again, and no turn is remembered. */
  function stop() {
    for (const timer of timers) clearTimer(timer);
    timers.clear();
    ended.clear();
  }

  return { create, update, remove, post, botPost, send, held, view, turnEnded, stop };
}

module.exports = { createBotGroups, SEND_PER_HOUR };
