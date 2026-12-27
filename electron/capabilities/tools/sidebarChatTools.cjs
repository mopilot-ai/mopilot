// The sidebar tools that act on a chat's own row (rename_chat, archive_chat, snooze_chat), and how every sidebar tool
// finds the chat it was given and names it in a consent card. Another chat asks the user each time.
'use strict';
const { ToolError } = require('../contract/registry.cjs');
const { isOwnChatMeta } = require('../../../shared/molly/chat.mjs');
const { clip } = require('../contract/policy.cjs');
const { validUntil } = require('../../../shared/snooze.mjs');
const { titleFrom } = require('./sessionControl.cjs');

/** A chat's name on a card, short enough that the question stays one line. */
const CARD_NAME = 18;

/** A time as a card says it: "Dec 28, 9:00 AM". */
const when = (at) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const SNOOZE_REFUSALS = {
  time: 'A chat can be snoozed only until a time ahead, within a year.',
  gone: "That chat is gone or archived, so it can't be snoozed.",
  waiting: "That chat is waiting on the user, so it can't be snoozed.",
};

/**
 * @param {object} o
 * @param {() => Map<string, any>} o.records the chat records
 * @param {(id: string) => boolean} [o.deleted]
 * @param {(id: string) => Promise<unknown>} [o.takeIn] gives a chat the sidebar lists, with no record yet, its record
 * @param {() => Promise<Map<string, string>>} [o.titles] chat id to the title the lists show
 */
function chatTargets({ records, deleted = () => false, takeIn = async () => null, titles = async () => new Map() }) {
  /** The record is there to act on: not deleted, not MoMo's or a bot's. */
  const check = (id) => {
    const rec = records().get(id);
    if (!rec || deleted(id) || isOwnChatMeta(rec.meta))
      throw new ToolError('No such chat. Use list_sidebar for the chat ids.', 'not_found');
  };
  return {
    check,
    /** The chat `given` names: this one ("self" or empty) or another one that can be acted on. */
    async resolve(caller, given) {
      const wanted = String(given).trim();
      if (!wanted || wanted.toLowerCase() === 'self' || wanted === caller) return caller;
      if (!records().has(wanted)) await takeIn(wanted);
      check(wanted);
      return wanted;
    },
    /** The chat's title as a card quotes it. */
    async name(id) {
      const title = (await titles().catch(() => new Map())).get(id);
      return `"${clip(title || 'Untitled chat', CARD_NAME)}"`;
    },
  };
}

/**
 * @param {object} o
 * @param {Function} o.add registers one tool for the calling chat (sidebarTools.cjs)
 * @param {(caller: string, ctx: any, summary: string) => Promise<void>} o.consent asks the user, or throws
 * @param {ReturnType<typeof chatTargets>} o.targets
 * @param {any} o.chats what the writes go through
 * @returns {(() => void)[]} removes the tools
 */
function registerChatRowTools({ add, consent, targets, chats }) {
  const chatId = { type: 'string', description: 'A chat id from list_sidebar, or "self" for this session' };
  /** Another chat asks first; it is looked for again after the card, which may have waited long. */
  const allowed = async (caller, ctx, id, summary) => {
    if (id === caller) return;
    await consent(caller, ctx, await summary(await targets.name(id)));
    targets.check(id);
  };
  const stillHeld = (id) => {
    const why = chats.held(id);
    if (why) throw new ToolError(`That chat ${why}, so it can't be archived.`, 'chat_busy');
  };
  const archivedAt = (id) => chats.meta(id)?.archived ?? null;

  return [
    add(
      'rename_chat',
      'Rename a chat in the sidebar ("self" for this session). Renaming another chat asks the user.',
      { session_id: chatId, title: { type: 'string', description: 'The new title (1 to 200 characters of plain text)' } },
      ['session_id', 'title'],
      'act',
      async (args, caller, ctx) => {
        const title = titleFrom(args.title);
        const id = await targets.resolve(caller, args.session_id);
        await allowed(caller, ctx, id, (name) => `rename ${name} to "${clip(title, CARD_NAME)}"`);
        await chats.rename(id, title);
        return { session_id: id, title, said: 'Renamed the chat.' };
      },
    ),
    add(
      'archive_chat',
      'Archive a chat, or restore an archived one with archived false. Another chat asks the user. This chat, and one that is working, waiting on the user, holds queued messages or runs a terminal, cannot be archived.',
      { session_id: chatId, archived: { type: 'boolean' } },
      ['session_id', 'archived'],
      'act',
      async (args, caller, ctx) => {
        const id = await targets.resolve(caller, args.session_id);
        const done = (changed, said) => ({ session_id: id, archived: args.archived, changed, said });
        if (args.archived) {
          if (id === caller) throw new ToolError("This chat is running this request, so it can't be archived.", 'chat_busy');
          if (archivedAt(id) !== null) return done(false, 'It is already archived.');
          stillHeld(id);
        } else if (archivedAt(id) === null) return done(false, 'It is not archived.');
        await allowed(caller, ctx, id, (name) => `${args.archived ? 'archive' : 'unarchive'} ${name}`);
        if (!args.archived) {
          await chats.unarchive(id);
          return done(true, 'Restored the chat.');
        }
        stillHeld(id);
        if (!chats.archive(id)) throw new ToolError("Couldn't archive the chat.", 'save_failed');
        return done(true, 'Archived the chat.');
      },
    ),
    add(
      'snooze_chat',
      'Snooze a chat until a time: it leaves the sidebar lists and comes back then. until null brings it back now. Another chat asks the user.',
      {
        session_id: chatId,
        until: { type: ['string', 'null'], description: 'An ISO 8601 time such as 2027-01-04T09:00:00-08:00, or null to wake it' },
      },
      ['session_id', 'until'],
      'act',
      async (args, caller, ctx) => {
        const until = args.until === null ? null : Date.parse(args.until);
        if (until !== null && !validUntil(until, chats.now())) throw new ToolError(SNOOZE_REFUSALS.time, 'bad_args');
        const id = await targets.resolve(caller, args.session_id);
        await allowed(caller, ctx, id, (name) => (until === null ? `wake ${name}` : `snooze ${name} until ${when(until)}`));
        if (until === null) {
          const changed = chats.wake(id);
          return { session_id: id, until: null, changed, said: changed ? 'Brought it back.' : 'It was not snoozed.' };
        }
        const r = chats.snooze(id, until);
        if (!r.ok) throw new ToolError(SNOOZE_REFUSALS[r.reason], r.reason === 'time' ? 'bad_args' : `chat_${r.reason}`);
        return { session_id: id, until: new Date(until).toISOString(), said: `Snoozed it until ${when(until)}.` };
      },
    ),
  ];
}

module.exports = { chatTargets, registerChatRowTools, CARD_NAME };
