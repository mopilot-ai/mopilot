// A bot's chat that waits on its owner: no ordinary list shows a bot's chats, so the bots' own view says which of them waits and for what, and the pages are told the moment that changes and only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { botsWorld } from './support/botsWorld.ts';
import { world } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { createBotGroups } = require('../electron/molly/groups.cjs');

const told = (w: any) => w.broadcasts.filter((c: any) => (c.channel ?? c) === 'molly:changed').length;

test('a worker with a card up is named with what it waits for, until the card is answered', async () => {
  const w = botsWorld();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.internals.botChats.open(bot, 'worker', 3);
  const needs = () => w.service.state().bots[0].chats.find((c: any) => c.chatId === chatId).needs;
  assert.equal(needs(), null);
  const before = told(w);
  w.turn(chatId, true);
  assert.equal(told(w), before, 'work that goes on is no news for the pages');

  w.state.cards.set(chatId, 'approval');
  w.service.turnChanged(chatId);
  assert.equal(needs(), 'approval');
  assert.equal(told(w), before + 1);
  w.service.turnChanged(chatId);
  assert.equal(told(w), before + 1, 'said once');

  w.state.cards.set(chatId, 'question');
  w.service.turnChanged(chatId);
  assert.equal(needs(), 'question');
  assert.equal(told(w), before + 2);

  w.state.cards.delete(chatId);
  w.service.turnChanged(chatId);
  assert.equal(needs(), null);
  assert.equal(told(w), before + 3, 'answered: the mark goes');
  w.done();
});

test('a turn that stopped for its owner counts as an approval also before its card is read', async () => {
  const w = botsWorld();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.internals.botChats.open(bot, 'side');
  w.state.awaiting.add(chatId);
  assert.equal(w.service.state().bots[0].chats.find((c: any) => c.chatId === chatId).needs, 'approval');
  w.done();
});

test("reading the bots makes no live state for a chat the app does not follow, and an ordinary chat's card is not theirs", async () => {
  const w = botsWorld();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.internals.botChats.open(bot, 'side');
  w.state.unfollowed.add(chatId);
  assert.equal(w.service.state().bots[0].chats.find((c: any) => c.chatId === chatId).needs, null);
  assert.equal(w.service.internals.botChats.working(chatId), false);
  assert.equal(w.service.internals.botChats.stateOf(chatId), 'idle');

  w.records.set('mine', { segments: [{ kind: 'codex', nativeId: 'mine' }], updatedAt: 1, meta: {} });
  const before = told(w);
  w.state.cards.set('mine', 'approval');
  w.service.turnChanged('mine');
  assert.equal(told(w), before);
  // nothing is said while Bots are off
  w.state.unfollowed.clear();
  w.state.on = false;
  w.state.cards.set(chatId, 'approval');
  w.service.turnChanged(chatId);
  assert.equal(told(w), before);
  w.done();
});

test('a room says that a member asks something', async () => {
  const w = botsWorld();
  const a = w.service.createBot({ name: 'Molly' });
  const b = w.service.createBot({ name: 'Scout' });
  const groups = createBotGroups({
    ...w.service.internals,
    peers: () => null,
    broadcast: (c: string) => w.broadcasts.push(c),
    now: w.now,
    onError: (e: Error) => w.errors.push(e),
  });
  const g = groups.create({ name: 'Ship', botIds: [a.id, b.id] });
  await groups.post(g.id, 'Plan it');
  w.tick(10_000);
  w.state.cards.set(groups.view()[0].members.find((m: any) => m.name === 'Molly').chatId, 'question');
  assert.deepEqual(
    groups.view()[0].listening.map((m: any) => [m.name, m.state]),
    [
      ['Molly', 'question'],
      ['Scout', 'silent'],
    ],
  );
  // paused while it waits on its owner: the question stays, and the room is told of both
  w.service.updateBot(a.id, { paused: true });
  assert.deepEqual(
    groups.view()[0].listening.map((m: any) => [m.name, m.state, m.paused]),
    [
      ['Molly', 'question', true],
      ['Scout', 'silent', false],
    ],
  );
  w.done();
});

test('a card that comes up, and one that is answered, reach the pages from the chat’s own state', async () => {
  const cards = new Map<string, any[]>();
  const state: any = {
    has: () => true,
    get: (id: string) => ({ turn: 'running', queue: [], approvals: cards.get(id) ?? [], questions: [] }),
    patch: () => undefined,
    running: () => true,
    publish: () => undefined,
  };
  const w = world({
    controllerOf: () => ({
      ref: () => ({ kind: 'codex' }),
      state,
      send: () => ({ action: 'started' }),
    }),
  });
  const bot = (await w.handlers.get('molly:create')!({ name: 'Molly' })) as any;
  const { chatId } = ((await w.handlers.get('molly:openChat')!(bot.value.id, 'side')) as any).value;
  const before = told(w);
  cards.set(chatId, [{ id: 'a1', method: 'session/request_permission', params: {} }]);
  state.publish({ chatId, patch: { approvals: cards.get(chatId) } });
  assert.equal(told(w), before + 1);
  // a streamed word changes nothing the pages show
  state.publish({ chatId, patch: { text: 'more' } });
  state.publish({ chatId });
  assert.equal(told(w), before + 1);
  cards.delete(chatId);
  state.publish({ chatId, patch: { approvals: [] } });
  assert.equal(told(w), before + 2);
  w.stop?.();
});
