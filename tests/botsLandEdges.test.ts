// The odd inputs Bots meets once it is wired into the app: a wait that is already closed, a link with no address, a stored cut-off list that is not a list, a refusal without a reason, a chat with no live state, and a publish while the app closes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botsWorld } from './support/botsWorld.ts';
import { world } from './support/molly-ipc-world.ts';
import { waitFor } from './support/waitFor.ts';

test('a closed wait cannot be tried again, and a chat link with no address is no chat', async () => {
  const w = botsWorld();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check the build' });
  w.service.cancelWait(bot.id, wait.id);
  assert.throws(() => w.service.retryWait(bot.id, wait.id), { code: 'not_found' });
  assert.throws(() => w.service.checkLink(bot.id, 'session', undefined), { code: 'bad_link' });
});

test('after a quit, an item that is not in progress is left alone, and a kept list that is not a list marks nothing', async () => {
  const w = botsWorld();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  w.service.start()();
  await waitFor(() => w.store.setting.get('workers:running') !== null);
  const { chatId } = await w.service.internals.botChats.open(bot, 'worker', 1);
  w.service.addItem(bot.id, { title: 'Running' });
  w.service.linkItem(bot.id, 1, 'session', chatId);
  w.service.addItem(bot.id, { title: 'Later', status: 'planned' });
  w.turn(chatId, true);
  const next = botsWorld({ again: w });
  next.service.start()();
  await waitFor(() => next.service.item(bot.id, 1).status === 'needs_you');
  assert.equal(next.service.item(bot.id, 2).status, 'planned');
  next.store.setting.set(`cutoff:${bot.id}:1`, '{}');
  await assert.rejects(next.service.continueItem(bot.id, 1), { code: 'no_chat' });
  // an item no quit ever touched keeps no list at all
  await assert.rejects(next.service.continueItem(bot.id, 2), { code: 'no_chat' });
});

test('the wired app: the owner’s words go as their own turn, a refusal with no reason says so, and a publish never throws', async () => {
  const w = world();
  const ask = (channel: string, ...args: any[]) => w.handlers.get(channel)!(...args) as Promise<any>;
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  w.live.peerRuntime = { userTurn: (_chat: string, item: any) => ({ ...item, owners: true }) };
  w.service.addItem(bot.id, { title: 'Ship it' });
  await ask('molly:itemSay', bot.id, 1, 'Now');
  assert.equal(w.sent.at(-1).owners, true);

  // a chat the app holds no live state for reads as quiet
  w.live.controller.state.get = () => undefined;
  assert.equal((await ask('molly:state')).value.ok, true);

  w.live.controller.send = () => ({ action: 'failed' });
  const refused = await ask('molly:itemSay', bot.id, 1, 'Again');
  assert.equal(refused.error.message, 'The message could not be sent.');

  const publish = () => w.live.controller.state.publish({ chatId, patch: { turn: 'idle' } });
  w.live.controller.state.running = () => false;
  w.live.exitGate = { passed: true };
  assert.doesNotThrow(publish);
  w.live.exitGate = null;
  assert.doesNotThrow(publish);
  w.service.turnChanged = () => {
    throw new Error('store closed');
  };
  w.live.molly.turnChanged = w.service.turnChanged;
  assert.doesNotThrow(publish);
});
