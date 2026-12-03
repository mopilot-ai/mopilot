// A bot's chats are in no ordinary list, while its page still finds them: the window's maps, the sidebar families, search and the snapshot all skip them, and a later native session of one is its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapsFromSnapshot } from '../src/lib/chatMeta.ts';
import { isBotChat, botOwned, isOwnChat, ownOwned } from '../src/lib/botChats.ts';
import { mergeChatSearch } from '../src/lib/chatSearch.ts';
import { snapshotOf } from '../src/store/sidebarSnapshot.ts';
import { familiesOf } from '../src/lib/sidebarFamilyIndex.ts';

const thread = (id: string, updatedAt = 1, title = id) => ({ id, updatedAt, title }) as any;

test('the maps carry a bot chat under botChats and hide it with MoMo’s', () => {
  const maps = mapsFromSnapshot({
    chats: {
      a: { segments: [], kind: 'codex', meta: { bot: 'b1', botRole: 'home' } as any },
      m: { segments: [], kind: 'codex', meta: { momo: 'main' } as any },
      c: { segments: [], kind: 'codex', meta: {} as any },
    },
    newer: [],
  });
  assert.deepEqual(maps.botChats, { a: 'b1' });
  assert.deepEqual(maps.momoChats, { m: 'main' });
  assert.equal(isBotChat(maps.botChats, 'a'), true);
  assert.equal(isBotChat(maps.botChats, 'c'), false);
  assert.equal(isOwnChat(maps.momoChats, maps.botChats, 'a'), true);
  assert.equal(isOwnChat(maps.momoChats, maps.botChats, 'm'), true);
  assert.equal(isOwnChat(maps.momoChats, maps.botChats, 'c'), false);
  assert.equal(isOwnChat(undefined, undefined, null), false);
  assert.equal(isBotChat({ ['__proto__']: 'x' } as any, 'toString'), false);
  const segments = { a: [{ nativeId: 'a' }, { nativeId: 's9' }], c: [{ nativeId: 'c' }] };
  assert.equal(botOwned(maps.botChats, segments, 's9'), true);
  assert.equal(botOwned(maps.botChats, segments, 'a'), true);
  assert.equal(botOwned(maps.botChats, segments, 'c'), false);
  assert.equal(botOwned(undefined, segments, 's9'), false);
  assert.equal(ownOwned(maps.momoChats, maps.botChats, segments, 's9'), true);
  assert.equal(ownOwned(maps.momoChats, maps.botChats, segments, 'c'), false);
});

test('search never offers a bot chat, locally or from a harness', () => {
  const pool = mergeChatSearch({
    local: [thread('a', 2), thread('b', 1)],
    codex: [thread('b', 1)],
    botChats: { a: 'b1' },
    titleOf: (t: any) => t.title,
    term: '',
    limit: 10,
    titleOnly: true,
  });
  assert.deepEqual(
    pool.map((t: any) => t.id),
    ['b'],
  );
});

test('the sidebar snapshot and families skip a bot chat', () => {
  const threads = { a: thread('a'), b: thread('b') };
  const snap = snapshotOf(threads, {}, { a: 'b1' });
  assert.deepEqual(
    snap.rows.map((r: any) => r.id),
    ['b'],
  );
  const view = { children: {}, parents: {}, deliveries: {}, queue: [] } as any;
  const families = familiesOf(view, ['a', 'b'], threads, {}, { a: 'b1' }, 'listed');
  assert.deepEqual(families.roots, ['b']);
  assert.deepEqual(familiesOf(view, ['a', 'b'], threads, {}, { a: 'b1' }, 'listed').roots, ['b']);
});
