// The tools behind a bot's rhythms, and where each is offered: an ordinary bot chat waits on pull requests and schedules; a look-around run reads and suggests and nothing else of the bot's; a tidy-up run has bot_memory_tidy alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

function world(role: string | null, extra: any = {}) {
  const seen: any[] = [];
  const service = {
    enabled: true,
    botOfChat: () => 'b1',
    roleOfChat: () => role,
    list: () => [],
    items: () => [],
    suggest: (...a: any[]) => (seen.push(['suggest', ...a]), { id: 's' }),
    watchPr: (...a: any[]) => (seen.push(['watchPr', ...a]), { id: 'w' }),
    schedule: (...a: any[]) => (seen.push(['schedule', ...a]), { id: 'r' }),
    tidyMemory: (...a: any[]) => (seen.push(['tidy', ...a]), { moved: 0 }),
    ...extra,
  };
  const registry = new Registry();
  registerMollyTools(registry, { service, owner: (ctx: any) => ctx?.chatId ?? 'c1' });
  const offered = (name: string) => registry.tools.get(name).visibleTo('c1');
  const call = (name: string, args: any) => {
    try {
      return registry.tools.get(name).handler(args, { chatId: 'c1' });
    } catch (error: any) {
      return { refused: error.code };
    }
  };
  return { seen, offered, call };
}

test('an ordinary bot chat waits on a pull request and a schedule, with the defaults filled in', () => {
  assert.equal(world('worker').offered('bot_watch_pr'), false, 'a worker waits on nothing for the bot');
  for (const role of ['home', 'side', null]) {
    const w = world(role);
    assert.equal(w.offered('bot_watch_pr'), true, String(role));
    assert.equal(w.offered('bot_schedule'), true);
    assert.equal(w.offered('bot_memory_tidy'), false);
  }
  const w = world('home');
  w.call('bot_watch_pr', { url: 'https://github.com/a/b/pull/1' });
  w.call('bot_watch_pr', { url: 'u', attempt: 2, worker: 'w', item: 3, for_minutes: 30 });
  w.call('bot_schedule', { every: 'daily 09:00', prompt: 'Brief me' });
  assert.deepEqual(w.seen, [
    ['watchPr', 'b1', 'c1', { url: 'https://github.com/a/b/pull/1', attempt: 1, worker: null, itemNumber: null, forMinutes: null }],
    ['watchPr', 'b1', 'c1', { url: 'u', attempt: 2, worker: 'w', itemNumber: 3, forMinutes: 30 }],
    ['schedule', 'b1', 'c1', { every: 'daily 09:00', prompt: 'Brief me' }],
  ]);
  assert.deepEqual(w.call('bot_memory_tidy', { ops: [] }), { refused: 'not_offered' });
});

test('a look-around run reads and suggests, and is offered none of the bot’s other writes', () => {
  const w = world('look');
  assert.equal(w.offered('bot_item_list'), true);
  assert.equal(w.offered('bot_suggest'), true);
  for (const name of ['bot_item_add', 'bot_memory_forget', 'bot_soul_update', 'bot_wait_create', 'bot_watch_pr', 'bot_memory_tidy'])
    assert.equal(w.offered(name), false, name);
  assert.deepEqual(w.call('bot_watch_pr', { url: 'u' }), { refused: 'not_offered' });
  w.call('bot_suggest', { text: 'Review #12' });
  assert.deepEqual(w.seen, [['suggest', 'b1', 'Review #12']]);
});

test('a tidy-up run is offered bot_memory_tidy alone', () => {
  const w = world('tidy');
  assert.equal(w.offered('bot_memory_tidy'), true);
  for (const name of ['bot_item_list', 'bot_suggest', 'bot_item_add', 'bot_list']) assert.equal(w.offered(name), false, name);
  w.call('bot_memory_tidy', { ops: [{ op: 'retire', line: 'L1', reason: 'stale' }] });
  assert.deepEqual(w.seen, [['tidy', 'b1', 'c1', [{ op: 'retire', line: 'L1', reason: 'stale' }]]]);
});

test('a service without roles treats every bot chat as an ordinary one', () => {
  const w = world(null, { roleOfChat: undefined });
  assert.equal(w.offered('bot_watch_pr'), true);
  assert.equal(w.offered('bot_memory_tidy'), false);
});

test('bot_reply is offered only in a conversation from outside, and an answer that fails later keeps its code', async () => {
  const replies: any[] = [];
  const asks = {
    reply: async (...a: any[]) => {
      replies.push(a);
      if (a[2] === 'bad') throw Object.assign(new Error('This chat answers no request from outside.'), { code: 'no_thread' });
      if (a[2] === 'plain') throw new Error('network down');
      return { url: 'u' };
    },
  };
  const make = (role: string) => {
    const registry = new Registry();
    registerMollyTools(registry, { service: { enabled: true, botOfChat: () => 'b1', roleOfChat: () => role }, owner: () => 'c1', asks });
    return registry.tools.get('bot_reply');
  };
  assert.equal(make('home').visibleTo('c1'), false);
  const tool = make('ask');
  assert.equal(tool.visibleTo('c1'), true);
  assert.deepEqual(await tool.handler({ text: 'hi' }, {}), { url: 'u' });
  assert.deepEqual(replies[0], ['b1', 'c1', 'hi']);
  await assert.rejects(tool.handler({ text: 'bad' }, {}), (e: any) => e.code === 'no_thread');
  await assert.rejects(tool.handler({ text: 'plain' }, {}), (e: any) => e.message === 'network down' && e.code === undefined);
  const noIntake = new Registry();
  registerMollyTools(noIntake, { service: { enabled: true, botOfChat: () => 'b1', roleOfChat: () => 'ask' }, owner: () => 'c1' });
  assert.throws(
    () => noIntake.tools.get('bot_reply').handler({ text: 'x' }, {}),
    (e: any) => e.code === 'unavailable',
  );
});

test('group_post is offered only in a group chat; bot_send in the bot’s own chats, never a request’s', async () => {
  const seen: any[] = [];
  const groups = {
    botPost: async (...a: any[]) => (seen.push(['post', ...a]), { id: 1 }),
    send: async (...a: any[]) => (seen.push(['send', ...a]), { to: 'Scout' }),
  };
  const make = (role: string | null, withGroups = true) => {
    const registry = new Registry();
    registerMollyTools(registry, {
      service: { enabled: true, botOfChat: () => 'b1', roleOfChat: () => role },
      owner: () => 'c1',
      ...(withGroups ? { groups } : {}),
    });
    return registry;
  };
  assert.equal(make('home').tools.get('group_post').visibleTo('c1'), false);
  assert.equal(make('group').tools.get('group_post').visibleTo('c1'), true);
  assert.equal(make('ask').tools.get('bot_send').visibleTo('c1'), false);
  for (const role of ['home', 'side', 'group', null]) assert.equal(make(role).tools.get('bot_send').visibleTo('c1'), true, String(role));
  await make('group').tools.get('group_post').handler({ text: '@scout go' }, {});
  await make('home').tools.get('bot_send').handler({ bot: 'Scout', text: 'help' }, {});
  assert.deepEqual(seen, [
    ['post', 'b1', 'c1', '@scout go'],
    ['send', 'b1', 'Scout', 'help', 'c1'],
  ]);
  assert.throws(
    () => make('group', false).tools.get('group_post').handler({ text: 'x' }, {}),
    (e: any) => e.code === 'unavailable',
  );
  assert.throws(
    () => make('home', false).tools.get('bot_send').handler({ bot: 'x', text: 'x' }, {}),
    (e: any) => e.code === 'unavailable',
  );
});
