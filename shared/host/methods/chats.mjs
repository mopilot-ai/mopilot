// The wire declaration of `host.chats` (feature `chatList`): the chats this Host holds, newest activity first. A read, so it has no epoch and no key; each row carries the chat's current epoch for the requests that follow. Bounded by `limit` and paged by an opaque cursor (feature `chatPaging`), never counted, so nothing about chats a client may not see (the chat veil leaves them out of the rows before a page is cut) can be told by a total. `host.chats.watch` (feature `chatEvents`) tells the connection of each change to a row as it happens. `host.native.read` (feature `nativeRead`, #5576) is one page of a listed native session's transcript, read-only, oldest first: `chatId` a native row's (`native:<family>:<id>`), `cursor` the opaque `next` (or `end`) of a page before, bound to that session (`bad_cursor` on another), `limit` 1 to 200 items (default 100), a hard cap (the Host caps the page's bytes too); the answer is `{ items, next?, end?, cut? }` (`next` while more is already written, always past the place asked for: a Claude Code line with more items than fit is cut inside and `next` goes on inside it, nothing lost; `end`, a Claude Code session's last page only, the place to read what is written later from (inside an over-long line still being written, it keeps skipping that line), so a client follows a live session by reading from it again; each request is bounded by its own time (`read_timed_out`), also when it shares a read another request started; `cut` how many items of one Codex turn too long for a page were left out).
import { CHAT_ORIGINS, NATIVE_EVENTS_FEATURE, NATIVE_LIST_FEATURE, NATIVE_READ_FEATURE, parseNativeChatId } from '../nativeChats.mjs';

export const CHAT_LIST_FEATURE = 'chatList';
export const CHAT_PAGING_FEATURE = 'chatPaging';
export const CHAT_EVENTS_FEATURE = 'chatEvents';
/** The most chats one answer lists (and the default). */
export const CHAT_LIST_MAX = 200;
/** The most items one page of a native session holds, and the default (host/src/native/nativeItems.mjs NATIVE_READ_LIMIT). */
export const NATIVE_READ_MAX = 200;
const NATIVE_READ_DEFAULT = 100;

export default (/** @type {{ bad: (message: string) => Error }} */ kit) => ({
  features: [CHAT_LIST_FEATURE, CHAT_PAGING_FEATURE, CHAT_EVENTS_FEATURE, NATIVE_LIST_FEATURE, NATIVE_EVENTS_FEATURE, NATIVE_READ_FEATURE],
  methods: {
    'host.chats': {
      access: /** @type {const} */ ('paired'),
      requires: [CHAT_LIST_FEATURE],
      parse: (/** @type {any} */ p) => {
        const limit = p.limit ?? CHAT_LIST_MAX;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > CHAT_LIST_MAX)
          throw kit.bad(`A chat list holds 1 to ${CHAT_LIST_MAX} chats.`);
        const cursor = p.cursor;
        if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 300))
          throw kit.bad('That is not a place in this list.');
        const origin = p.origin;
        if (origin !== undefined && !CHAT_ORIGINS.includes(origin))
          throw kit.bad('Chats come from this machine, from its native sessions, or both.');
        // `host` is the default and is never sent on, so an older Host is not asked for it
        return { limit, ...(cursor === undefined ? {} : { cursor }), ...(origin === undefined || origin === 'host' ? {} : { origin }) };
      },
    },
    'host.native.read': {
      access: /** @type {const} */ ('paired'),
      requires: [NATIVE_READ_FEATURE],
      parse: (/** @type {any} */ p) => {
        if (!parseNativeChatId(p.chatId)) throw kit.bad('That is not a session started outside MoPilot.');
        const limit = p.limit ?? NATIVE_READ_DEFAULT;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > NATIVE_READ_MAX)
          throw kit.bad(`A page holds 1 to ${NATIVE_READ_MAX} items.`);
        const cursor = p.cursor;
        if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 1000))
          throw kit.bad('That is not a place in this session.');
        return { chatId: p.chatId, limit, ...(cursor === undefined ? {} : { cursor }) };
      },
    },
    'host.chats.watch': {
      access: /** @type {const} */ ('paired'),
      requires: [CHAT_EVENTS_FEATURE],
      // `native: true` also tells this connection of native rows (feature `nativeEvents`); without it the events are the Host's own chats' as before
      parse: (/** @type {any} */ p) => {
        if (p.native !== undefined && typeof p.native !== 'boolean') throw kit.bad('That is not a choice of events.');
        return p.native === true ? { native: true } : {};
      },
    },
  },
});
