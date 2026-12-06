// A window applies one chat's change to every per-chat map: a bot's other chats stay hidden when one of its chats changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { applyChat, CHAT_MAP_FIELDS, chatMapsOf, mapsFromSnapshot } from '../src/lib/chatMeta.ts';
import type { ChatMeta, ChatView } from '../src/lib/chatMeta.ts';

const view = (meta: Partial<ChatMeta> = {}): ChatView => ({
  segments: null,
  meta: {
    pinned: false,
    unread: false,
    worktreeOf: null,
    projectId: null,
    archived: null,
    account: null,
    config: null,
    goalHeld: null,
    notes: [],
    computerGrants: [],
    ...meta,
  } as ChatMeta,
});

test('chatMapsOf picks every map the meta fills, so applyChat never drops one', () => {
  const snapshot = mapsFromSnapshot({ chats: {}, newer: [] });
  assert.deepEqual([...CHAT_MAP_FIELDS].sort(), Object.keys(snapshot).sort());
  // the store holds other state beside the maps: only the maps are picked
  const picked = chatMapsOf({ ...snapshot, route: 'home' } as never);
  assert.deepEqual(Object.keys(picked).sort(), [...CHAT_MAP_FIELDS].sort());
  for (const k of CHAT_MAP_FIELDS) assert.equal(picked[k], snapshot[k]);
});

test("one bot chat's change keeps the bot's other chats out of every list", () => {
  const home = view({ bot: 'molly', botRole: 'home' } as Partial<ChatMeta>);
  const side = view({ bot: 'molly', botRole: 'side' } as Partial<ChatMeta>);
  const store = { ...mapsFromSnapshot({ chats: { h: home, s1: side, s2: side, c: view() }, newer: [] }), threads: {} };
  assert.deepEqual(store.botChats, { h: 'molly', s1: 'molly', s2: 'molly' });
  // a run updates one side chat's meta, then an ordinary chat changes
  const after = applyChat(chatMapsOf(store), 's1', view({ bot: 'molly', botRole: 'side', unread: true } as Partial<ChatMeta>));
  assert.deepEqual(after.botChats, { h: 'molly', s1: 'molly', s2: 'molly' });
  assert.deepEqual(after.unread, { s1: true });
  const next = applyChat({ ...store, ...after }, 'c', view({ pinned: true }));
  assert.deepEqual(next.botChats, { h: 'molly', s1: 'molly', s2: 'molly' });
  assert.equal(next.botChats, after.botChats);
});

test('a map left out of what applyChat is given is replaced by that one chat, so every caller passes chatMapsOf', () => {
  const side = view({ bot: 'molly', botRole: 'side' } as Partial<ChatMeta>);
  const { botChats: _left, ...partial } = mapsFromSnapshot({ chats: { a: side, b: side }, newer: [] });
  assert.deepEqual(applyChat(partial, 'a', side).botChats, { a: 'molly' });
  // the window's callers pick the maps by chatMapsOf, never by a hand-written list
  const callers = ['src/store/boot.ts'];
  for (const file of callers) {
    const calls = [...fs.readFileSync(file, 'utf8').matchAll(/applyChat\(([^,]*),/g)].map((m) => m[1].trim());
    assert.ok(calls.length > 0, file);
    for (const arg of calls) assert.match(arg, /^chatMapsOf\(/, `${file}: applyChat(${arg}, …)`);
  }
});

test('every map updateChatMaps writes is one chatMapsOf picks', () => {
  const source = fs.readFileSync('src/lib/chatMeta.ts', 'utf8');
  // the call's key may follow on the next line once a long value wraps
  const written = [...source.matchAll(/\bput\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]);
  assert.ok(written.length >= CHAT_MAP_FIELDS.length);
  for (const k of written) assert.ok(CHAT_MAP_FIELDS.includes(k as never), `put('${k}') is not in CHAT_MAP_FIELDS`);
});
