// Opening a chat lands on the Bots page for a bot's own chats while Bots are on, on the bot's Chat tab for its Home Chat, and as an ordinary chat otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

let botChats: Record<string, string> = { home1: 'b1', work1: 'b1' };
const { chatRoute, readBotChatsFrom } = await import('../src/lib/botChatRoute.ts');
const { setBotsOn } = await import('../src/lib/chatMeta.ts');
const { rememberMolly } = await import('../src/lib/mollyNow.ts');

const view = (chats: { chatId: string; role: string }[]) => ({ ok: true, bots: [{ id: 'b1', chats }] }) as any;

test('before the store tells where its bot chats are, every chat opens as an ordinary one', () => {
  setBotsOn(() => true);
  assert.deepEqual(chatRoute('work1'), { name: 'thread', id: 'work1' });
});

test('a bot’s chat opens on the Bots page: the Home Chat on its tab, any other under Chats', () => {
  readBotChatsFrom(() => botChats);
  setBotsOn(() => true);
  rememberMolly(
    view([
      { chatId: 'home1', role: 'home' },
      { chatId: 'work1', role: 'worker' },
    ]),
  );
  assert.deepEqual(chatRoute('home1'), { name: 'bots', botId: 'b1', tab: 'chat' });
  assert.deepEqual(chatRoute('work1'), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'work1' });
  // before the page has loaded, or when it failed, the chat still opens under its bot
  rememberMolly(null);
  assert.deepEqual(chatRoute('work1'), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'work1' });
  rememberMolly({ ok: false, error: { code: 'x', message: 'x' } } as any);
  assert.deepEqual(chatRoute('home1'), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'home1' });
  rememberMolly(view([]));
  assert.deepEqual(chatRoute('work1').name, 'bots');
});

test('any other chat opens as an ordinary chat, and so does a bot’s while Bots are off', () => {
  setBotsOn(() => true);
  assert.deepEqual(chatRoute('plain'), { name: 'thread', id: 'plain' });
  setBotsOn(() => false);
  assert.deepEqual(chatRoute('work1'), { name: 'thread', id: 'work1' });
  botChats = {};
  setBotsOn(() => true);
  assert.deepEqual(chatRoute('work1'), { name: 'thread', id: 'work1' });
});
