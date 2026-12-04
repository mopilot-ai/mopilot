// The tools a bot chat uses: its items (the owner's list of work), memory forget, its SOUL.md, suggestions, waits (time, pull request and schedule), the tidy-up's operations, and the other bots. They are listed only in a bot's chats, each only in the chat roles that offer it (a look-around run reads and suggests; a tidy-up run sends its operations), and act as that chat's bot, never one an argument names.

const { ToolError } = require('../capabilities/contract/registry.cjs');
const { OPTION_MAX, OPTIONS_MAX, shownEvent } = require('../../shared/molly/items.mjs');
const { eventList, EVENTS_MAX } = require('../../shared/molly/events.mjs');
const { botSettings } = require('../../shared/molly/settings.mjs');
const { WATCHABLE } = require('../../shared/molly/templates.mjs');
const { closeAllButAsk } = require('./requestChats.cjs');

const str = (description) => ({ type: 'string', description });
/** Where a tool is offered: the bot's own chats, a look-around run (reading, plus its suggestions), a tidy-up run (its one tool). Changing anything of the bot is its own decision, never one a request from outside ('ask') can make for it: a tool that changes something is offered there only by naming CHAT. */
const OWN = ['home', 'side', 'worker', 'group', null];
/** Every chat, the one answering someone outside included. */
const CHAT = [...OWN, 'ask'];
const READS = [...CHAT, 'look'];
/** What a look-around run is offered beside the items: a suggestion (the one thing it adds), and the owner's waits and automations, which hold their private words and so are not read to someone outside. */
const UNASKED = [...OWN, 'look'];
const num = (description) => ({ type: 'integer', description });

/**
 * @param {any} registry
 * @param {{ service: any, owner: (ctx: any) => string | null, asks?: any, groups?: any }} o the service, the chat a call came from, the requests intake, and the groups
 * @returns {() => void} removes the tools
 */
function registerMollyTools(registry, { service, owner, asks = null, groups = null }) {
  const roleOf = (chatId) => (typeof service.roleOfChat === 'function' ? service.roleOfChat(chatId) : null);
  /** The chat's bot, refused for any other chat, a chat whose role does not offer the tool, or a turned-off flag. */
  const scoped = (handler, roles) => (args, ctx) => {
    if (!service.enabled) throw new ToolError('Bots are off.', 'off');
    const chatId = owner(ctx);
    const botId = chatId ? service.botOfChat(chatId) : null;
    if (!botId) throw new ToolError('This is not a bot chat.', 'not_bot');
    if (!roles.includes(roleOf(chatId))) throw new ToolError('This tool is not offered in this run.', 'not_offered');
    const coded = (error) => (typeof error?.code === 'string' ? new ToolError(error.message, error.code) : error);
    try {
      const out = handler(args ?? {}, botId, chatId);
      // an answer that comes later (a reply posted to GitHub) refuses the same way
      return typeof out?.then === 'function'
        ? out.catch((error) => {
            throw coded(error);
          })
        : out;
    } catch (error) {
      throw coded(error);
    }
  };
  const add = (name, description, properties, required, policy, handler, roles = policy === 'observe' ? READS : OWN) =>
    registry.register({
      name,
      description,
      schema: { type: 'object', properties, required, additionalProperties: false },
      policy,
      // a bot keeps its own list and memory; the item, Memory and Activity views show every change and the owner can undo a forget
      authorizesItself: policy === 'act',
      visibleTo: (chatId) => service.enabled && !!service.botOfChat(chatId) && roles.includes(roleOf(chatId)),
      handler: scoped(handler, roles),
    });

  const disposers = [
    ...closeAllButAsk(registry, (chatId) => roleOf(chatId) === 'ask'),
    add(
      'bot_item_list',
      "List this bot's items: one deliverable or decision each, with its status, what it is waiting on and its question for the owner. Open items by default; include_closed adds finished ones.",
      {
        include_closed: { type: 'boolean', description: 'Also list done and canceled items' },
        status: str('Only items in this status (planned, working, waiting, needs_you, done, canceled)'),
      },
      [],
      'observe',
      (args, botId) =>
        service
          .items(botId, { includeClosed: args.include_closed === true, status: typeof args.status === 'string' ? args.status : null })
          .map((item) => ({
            number: item.number,
            title: item.title,
            status: item.status,
            done_means: item.doneMeans,
            ask: item.ask,
            updated_at: item.updatedAt,
            version: item.version,
          })),
    ),
    add(
      'bot_item_show',
      'One item with its links and its latest events (comments, status changes and links).',
      { number: num('The item number') },
      ['number'],
      'observe',
      (args, botId) => {
        const item = service.item(botId, args.number);
        if (!item) throw Object.assign(new Error(`No item #${args.number}.`), { code: 'not_found' });
        return { ...item, events: service.itemEvents(botId, args.number).map(shownEvent) };
      },
    ),
    add(
      'bot_item_add',
      'Open one item for a deliverable or decision the owner cares about. Write the title to be skimmed, and say what "done" means.',
      {
        title: str('What the work is, in plain words'),
        done_means: str('How the owner can tell it is done'),
        description: str('Optional detail: the area, the pull request, the constraint'),
      },
      ['title'],
      'act',
      (args, botId) => service.addItem(botId, { title: args.title, doneMeans: args.done_means, description: args.description }),
    ),
    add(
      'bot_item_update',
      'Change one item: its status, a comment (this is how you report progress), a question for the owner with quick-reply options, or what it waits on. Pass expected_version (from bot_item_show) when your change depends on what you read; a stale write is refused and you read it again.',
      {
        number: num('The item number'),
        status: str('planned, working, waiting, needs_you, done or canceled'),
        comment: str('A short progress note the owner reads'),
        ask: str('One question for the owner, under 140 characters, ending in ?'),
        options: {
          type: 'array',
          items: { type: 'string' },
          description: `Up to ${OPTIONS_MAX} quick replies, each under ${OPTION_MAX} characters`,
        },
        recommended: num('The 1-based option you recommend'),
        note: str('With waiting: what it waits on'),
        expected_version: num('The version you read; a newer one refuses this change'),
      },
      ['number'],
      'act',
      (args, botId) => {
        const patch = {
          number: args.number,
          status: args.status,
          comment: args.comment,
          note: args.note,
          expectedVersion: args.expected_version,
        };
        if (typeof args.ask === 'string')
          patch.ask = {
            text: args.ask,
            options: args.options,
            recommended: Number.isSafeInteger(args.recommended) ? args.recommended - 1 : null,
          };
        return service.updateItem(botId, args.number, patch, { actor: 'bot' });
      },
    ),
    add(
      'bot_item_comment',
      'Add a comment to one item, without changing its status. Put worker results, screenshots and decisions here.',
      { number: num('The item number'), text: str('The comment; Markdown is kept') },
      ['number', 'text'],
      'act',
      // a comment written while answering someone outside is kept as such: the bot's own chats read it as their words
      (args, botId, chatId) =>
        service.updateItem(botId, args.number, { comment: args.text }, { actor: roleOf(chatId) === 'ask' ? 'outside' : 'bot' }),
      CHAT,
    ),
    add(
      'bot_item_link',
      'Link something to one item: the session of a worker you started, its pull request, a URL or a file.',
      {
        number: num('The item number'),
        kind: str('session, pr, url, file or automation'),
        ref: str('The chat id, pull request URL, URL or path'),
      },
      ['number', 'kind', 'ref'],
      'act',
      (args, botId) => service.linkItem(botId, args.number, args.kind, args.ref),
    ),
    add(
      'bot_item_close',
      'Close one item when its "done means" is met, or when it is dropped. A closed item stays closed.',
      {
        number: num('The item number'),
        note: str('One line on how it ended or why it was dropped'),
        canceled: { type: 'boolean', description: 'True when the work was dropped' },
      },
      ['number'],
      'act',
      (args, botId) => service.closeItem(botId, args.number, { note: args.note, status: args.canceled === true ? 'canceled' : 'done' }),
    ),
    add(
      'bot_memory_forget',
      'Forget one line of MEMORY.md, matched by its words. The line is kept in History so the owner can undo it.',
      { fact: str('A few distinctive words of the line') },
      ['fact'],
      'act',
      (args, botId) => service.forgetMemory(botId, args.fact),
    ),
    add(
      'bot_soul_update',
      'Write your SOUL.md: who you are, how you work and what you must never do. Keep any "## Never" section as it is unless your owner changes it.',
      { text: str('The whole SOUL.md, as Markdown') },
      ['text'],
      'act',
      (args, botId) => ({ saved: service.updateSoul(botId, args.text) }),
    ),
    add(
      'bot_suggest',
      "Add one line to your owner's Suggestions: a next step you noticed while looking around. Never repeats one the owner dismissed.",
      { text: str('One concrete next step, in plain words') },
      ['text'],
      'act',
      (args, botId) => service.suggest(botId, args.text),
      UNASKED,
    ),
    add(
      'bot_wait_list',
      'The waits this bot has open: what each will tell the owner, and when.',
      {},
      [],
      'observe',
      (_args, botId) => service.waits(botId).filter((w) => w.status === 'open'),
      UNASKED,
    ),
    add(
      'bot_wait_create',
      'Promise one later message to your owner: a plain reminder ("10m", "2h") or a time (an ISO instant). It arrives in your Home Chat, or back here when that chat runs without asking and this one does not.',
      { when: str('A duration such as "10m" or "2h", or an ISO time'), prompt: str('What to tell your owner when it is due') },
      ['when', 'prompt'],
      'act',
      (args, botId, chatId) => service.addWait(botId, { when: args.when, prompt: args.prompt, from: chatId }),
    ),
    add('bot_wait_cancel', 'Cancel one open wait.', { id: str('The wait id, from bot_wait_list') }, ['id'], 'act', (args, botId) =>
      service.cancelWait(botId, args.id),
    ),
    add(
      'bot_list',
      'The bots on this Mac: each name and what it is for. Use it when a request belongs to another bot.',
      {},
      [],
      'observe',
      () => service.list().map((b) => ({ name: b.name, purpose: b.purpose, paused: b.paused })),
    ),
    add(
      'bot_watch_pr',
      'Wait on one pull request: you are woken once, on whichever comes first: CI finishing (passed or not), a merge conflict, a merge or close, new review feedback, or the deadline (2 hours unless you give one). Making it again replaces the old one. Start at attempt 1; after the last fix attempt, tell your owner instead of waiting again.',
      {
        url: str("The pull request's full GitHub URL"),
        attempt: num('The fix attempt this wait is for: 1 or 2'),
        worker: str('The chat id of the worker that owns the pull request, if there is one'),
        item: num('The item it serves'),
        for_minutes: num('How long to wait at most, in minutes (default 120)'),
      },
      ['url'],
      'act',
      (args, botId, chatId) =>
        service.watchPr(botId, chatId, {
          url: args.url,
          attempt: args.attempt ?? 1,
          worker: args.worker ?? null,
          itemNumber: args.item ?? null,
          forMinutes: args.for_minutes ?? null,
        }),
    ),
    add(
      'bot_schedule',
      'Do something on a schedule, in this chat: "every 2h", "daily 09:00", "weekdays 09:00" or "weekly mon 09:00" (this computer\'s time). One request is one schedule; cancel it with bot_wait_cancel.',
      { every: str('How often'), prompt: str('What to do each time, as your owner would ask it') },
      ['every', 'prompt'],
      'act',
      (args, botId, chatId) => service.schedule(botId, chatId, { every: args.every, prompt: args.prompt }),
    ),
    add(
      'bot_on_event',
      `Do something whenever an event happens on GitHub or Linear, in your Home Chat: ${Object.entries(WATCHABLE)
        .map(([source, events]) => `${source}: ${events.join(', ')}`)
        .join('; ')}. Make one only when your owner agreed; at most ${EVENTS_MAX}.`,
      {
        source: str('github or linear'),
        event: str('The event, from the list above'),
        prompt: str('What to do each time, as your owner would ask it'),
      },
      ['source', 'event', 'prompt'],
      'act',
      (args, botId, chatId) => {
        // an automation runs in the Home Chat, so a chat stricter than that one does not leave work there
        const held = service.homeHolds?.(botId, chatId);
        if (held)
          throw Object.assign(new Error('Your Home Chat runs without asking and this chat does not; make this automation there.'), {
            code: held,
          });
        const had = botSettings(service.bot(botId).settings).events;
        const made = { id: require('node:crypto').randomUUID(), source: args.source, event: args.event, prompt: args.prompt };
        if (eventList([made]).length === 0)
          throw Object.assign(new Error('MoPilot does not watch that event; pick one from the list, with words for what to do.'), {
            code: 'bad_event',
          });
        if (had.length >= EVENTS_MAX)
          throw Object.assign(new Error(`A bot keeps at most ${EVENTS_MAX} event automations.`), { code: 'too_many' });
        service.setSettings(botId, { events: [...had, made] });
        return made;
      },
    ),
    add(
      'bot_event_list',
      'The event automations this bot keeps.',
      {},
      [],
      'observe',
      (_args, botId) => botSettings(service.bot(botId).settings).events,
      UNASKED,
    ),
    add('bot_event_remove', 'Stop one event automation.', { id: str('Its id, from bot_event_list') }, ['id'], 'act', (args, botId) => {
      const had = botSettings(service.bot(botId).settings).events;
      if (!had.some((e) => e.id === args.id)) throw Object.assign(new Error('No such event automation.'), { code: 'not_found' });
      service.setSettings(botId, { events: had.filter((e) => e.id !== args.id) });
      return { removed: args.id };
    }),
    add(
      'bot_memory_tidy',
      "Send this tidy-up run's operations on your numbered MEMORY.md lines (merge, retire, demote). The app checks each one, applies those that fit, keeps every line that leaves word for word in memory/, and records one Undo for your owner.",
      {
        ops: {
          type: 'array',
          items: { type: 'object' },
          description: "The operations, as described in the run's message; an empty list changes nothing",
        },
      },
      ['ops'],
      'act',
      (args, botId, chatId) => service.tidyMemory(botId, chatId, args.ops),
      ['tidy'],
    ),
    add(
      'bot_reply',
      'Answer the request this conversation came from, in its thread (the GitHub issue or pull request, the Linear issue, the Slack thread), as you. It is marked as sent by a bot for your owner. Keep it short; long results go on an item.',
      { text: str('The reply; Markdown is kept') },
      ['text'],
      'act',
      (args, botId, chatId) => {
        if (!asks) throw Object.assign(new Error('Replies to requests are not available here.'), { code: 'unavailable' });
        return asks.reply(botId, chatId, args.text);
      },
      ['ask'],
    ),
    add(
      'group_post',
      'Say something in the group this chat is for. Mention a member with @name to hand work to them; everyone in the room sees it.',
      { text: str('What to say in the room; Markdown is kept') },
      ['text'],
      'act',
      (args, botId, chatId) => {
        if (!groups) throw Object.assign(new Error('Groups are not available here.'), { code: 'unavailable' });
        return groups.botPost(botId, chatId, args.text);
      },
      ['group'],
    ),
    add(
      'bot_send',
      "Ask another of your owner's bots for something, in its Home Chat; it answers with bot_send to you. Use it when the work fits that bot's purpose (bot_list names them).",
      { bot: str("The other bot's name"), text: str('The request') },
      ['bot', 'text'],
      'act',
      (args, botId, chatId) => {
        if (!groups) throw Object.assign(new Error('Asking other bots is not available here.'), { code: 'unavailable' });
        return groups.send(botId, args.bot, args.text, chatId);
      },
    ),
  ];
  return () => {
    for (const off of disposers) off();
  };
}

module.exports = { registerMollyTools };
