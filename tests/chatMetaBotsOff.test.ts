// A bot's worker and side chats show as ordinary chats while Bots are off; its home, request and background chats stay hidden, and everything hides again once Bots are on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChat, setBotsOn } from '../src/lib/chatMeta.ts';

const chat = (role: string) => ({ meta: { bot: 'b1', botRole: role } }) as any;
const hidden = (role: string) => Object.hasOwn(applyChat({ botChats: {} } as any, 'c1', chat(role)).botChats ?? {}, 'c1');

test('while Bots are off only worker and side chats show', () => {
  setBotsOn(() => false);
  assert.equal(hidden('worker'), false);
  assert.equal(hidden('side'), false);
  for (const role of ['home', 'ask', 'group', 'look', 'tidy']) assert.equal(hidden(role), true, role);
  setBotsOn(() => true);
  for (const role of ['worker', 'side', 'home']) assert.equal(hidden(role), true, role);
  assert.equal(hidden('nonsense'), true);
});
