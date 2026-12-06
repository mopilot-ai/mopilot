// The recent-chats pages the phone reads and joins: what a Mac's answer must look like, and how a next page lands on the chats shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// a variable path keeps the phone's React Native typings out of the root TypeScript program
const chatPagesPath = '../mobile/src/chatPages.ts';
const { appendChats, CHAT_PAGE, chatPage, readChatWindow } = await import(chatPagesPath);

test('a page is a list of chats with ids; `more` is true only when the Mac says true', () => {
  assert.equal(CHAT_PAGE, 50);
  assert.deepEqual(chatPage({ chats: [{ id: 'a' }], more: true }), { chats: [{ id: 'a' }], more: true });
  for (const more of [undefined, false, 1, 'yes', null]) assert.equal(chatPage({ chats: [], more }).more, false, `more ${String(more)}`);
  for (const bad of [null, undefined, 'x', {}, { chats: 'a' }, { chats: [null] }, { chats: [{ title: 'no id' }] }, { chats: [{ id: 7 }] }])
    assert.throws(() => chatPage(bad), /Could not read chats\./, JSON.stringify(bad));
});

test('the next page joins the chats shown: a chat in both keeps its first place and its newest data, and a cleared list starts over', () => {
  const a = { id: 'a', title: 'A' };
  const b = { id: 'b', title: 'B' };
  const b2 = { id: 'b', title: 'B renamed' };
  const c = { id: 'c', title: 'C' };
  assert.deepEqual(appendChats([a, b], [b2, c]), [a, b2, c]);
  assert.deepEqual(appendChats([a], []), [a]);
  assert.deepEqual(appendChats(null, [c]), [c]);
  const shown = [a, b];
  appendChats(shown, [c]);
  assert.deepEqual(shown, [a, b], 'the list shown is not changed in place');
});

test('reading the current window replaces duplicates but advances by the number of rows the computer sent', async () => {
  const asks: { limit: number; offset?: number }[] = [];
  const result = await readChatWindow(
    201,
    async (params: (typeof asks)[number]) => {
      asks.push(params);
      if (params.offset === 2) return { chats: [{ id: 'b', title: 'New' }, { id: 'c' }], more: true };
      if (params.offset === 4) return { chats: [{ id: 'd' }] };
      return { chats: [{ id: 'a' }, { id: 'b' }], more: true };
    },
    () => true,
  );
  assert.deepEqual(asks, [{ limit: 200 }, { limit: 199, offset: 2 }, { limit: 197, offset: 4 }]);
  assert.deepEqual(result, { chats: [{ id: 'a' }, { id: 'b', title: 'New' }, { id: 'c' }, { id: 'd' }], more: false });
});

test('a window that was retired between pages discards its answer without fetching further', async () => {
  let current = true;
  let count = 0;
  const request = async () => {
    if (++count === 2) current = false;
    return { chats: [{ id: 'a' }], more: true };
  };
  assert.equal(await readChatWindow(201, request, () => current), null);
  assert.equal(count, 2);
  assert.equal(await readChatWindow(50, request, () => false), null);
  assert.equal(count, 3);
});

test('a refresh with an empty nonterminal page or an out-of-range offset cannot publish an incomplete window', async () => {
  const empty = { chats: [], more: true };
  await assert.rejects(
    readChatWindow(
      50,
      async () => empty,
      () => true,
    ),
    /Could not read chats/,
  );
  await assert.rejects(
    readChatWindow(
      251,
      async ({ offset }: { offset?: number }) => (offset ? empty : { chats: [{ id: 'a' }], more: true }),
      () => true,
    ),
    /Could not read chats/,
  );
  const offsets: number[] = [];
  const rows = Array.from({ length: 200 }, (_, index) => ({ id: String(index) }));
  await assert.rejects(
    readChatWindow(
      10_201,
      async ({ offset = 0 }: { offset?: number }) => {
        offsets.push(offset);
        return { chats: rows, more: true };
      },
      () => true,
    ),
    /Could not read chats/,
  );
  assert.equal(offsets.at(-1), 10_000, 'do not ask for an offset the Mac would clamp back to the previous page');
});
