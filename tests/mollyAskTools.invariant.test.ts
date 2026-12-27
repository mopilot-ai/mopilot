// Invariant: which bot tools each chat role is offered, listed in full. A chat answering someone outside ('ask') changes nothing of the bot except a comment on an item and its reply in the thread, and its context never carries the bot's private memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { botBlock } from '../shared/molly/context.mjs';
import { BOT_ROLES } from '../shared/molly/chat.mjs';
import { registeredTools } from './support/registered-tools.ts';

const require = createRequire(import.meta.url);
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { ASK_TOOLS } = require('../electron/molly/requestChats.cjs');

const ITEMS = ['bot_item_list', 'bot_item_show', 'bot_list'];
const READ = [...ITEMS, 'bot_event_list', 'bot_wait_list'];
const OWN = [
  ...READ,
  'bot_event_remove',
  'bot_item_add',
  'bot_item_close',
  'bot_item_comment',
  'bot_item_link',
  'bot_item_update',
  'bot_memory_add',
  'bot_memory_forget',
  'bot_on_event',
  'bot_schedule',
  'bot_send',
  'bot_soul_update',
  'bot_suggest',
  'bot_wait_cancel',
  'bot_wait_create',
  'bot_watch_pr',
  'bot_worker_start',
];
/** A worker reads the items and writes on its own one: nothing else of the bot is its to change. */
const WORKER = ['bot_item_comment', 'bot_item_link', 'bot_item_list', 'bot_item_show'];
const OFFERED: Record<string, string[]> = {
  home: OWN,
  side: OWN,
  worker: WORKER,
  group: [...OWN, 'group_post'],
  ask: [...ASK_TOOLS],
  look: [...READ, 'bot_suggest'],
  tidy: ['bot_memory_tidy'],
};
/** The only tools that change something and may be offered to a chat answering someone outside. */
const ASK_MAY_CHANGE = ['bot_item_comment', 'bot_reply'];

function registryFor(role: string) {
  const registry = new Registry();
  registerMollyTools(registry, { service: { enabled: true, botOfChat: () => 'b1', roleOfChat: () => role }, owner: () => 'c1' });
  return registry;
}

test('each bot chat role is offered exactly these tools', () => {
  assert.deepEqual(Object.keys(OFFERED).sort(), [...BOT_ROLES].sort(), 'a new role needs its tool list here');
  for (const [role, expected] of Object.entries(OFFERED)) {
    const offered = registryFor(role)
      .list({ chatId: 'c1' })
      .map((t: any) => t.name)
      .sort();
    assert.deepEqual(offered, [...expected].sort(), role);
  }
});

test('a chat answering someone outside can change nothing but a comment and its reply, and a direct call is refused', async () => {
  const registry = registryFor('ask');
  for (const tool of registry.tools.values()) {
    if (tool.policy === 'observe' || ASK_MAY_CHANGE.includes(tool.name)) continue;
    assert.equal(tool.visibleTo('c1'), false, tool.name);
    assert.throws(
      () => tool.handler({}, {}),
      (e: any) => e.code === 'not_offered',
      tool.name,
    );
    assert.equal((await registry.invoke('c1', 's', tool.name, {})).ok, false, tool.name);
  }
});

test('of every tool the app registers, and any added later, a chat answering someone outside sees and runs only the allowlist', async () => {
  assert.deepEqual([...ASK_TOOLS].sort(), ['bot_item_comment', 'bot_item_list', 'bot_item_show', 'bot_list', 'bot_reply']);
  const registry = registryFor('ask');
  const other = new Registry();
  const names = [...registeredTools().names, 'tool_added_later', 'mcp_server_ab12_run'];
  for (const name of names) {
    for (const r of [registry, other]) {
      if (!r.has(name)) r.register({ name, policy: 'observe', handler: () => ({ content: [] }) });
    }
  }
  assert.ok(names.length > 100, `only ${names.length} tools found`);
  assert.deepEqual(
    registry
      .list({ chatId: 'c1' })
      .map((t: any) => t.name)
      .sort(),
    [...ASK_TOOLS].sort(),
  );
  for (const name of names.filter((n) => !ASK_TOOLS.includes(n))) {
    const result = await registry.invoke('c1', 's', name, {});
    assert.equal(result.ok, false, name);
    assert.equal(result.error.code, 'unavailable', name);
  }
  // another role of a bot chat keeps the app's tools
  const home = registryFor('home');
  home.register({ name: 'browser_navigate', policy: 'observe', handler: () => ({ content: [] }) });
  assert.equal((await home.invoke('c1', 's', 'browser_navigate', {})).ok, true);
});

test('the allowlist is by name, and nothing else can register a tool under an allowed name', () => {
  const registry = registryFor('ask');
  for (const name of ASK_TOOLS) {
    const own = registry.tools.get(name);
    assert.throws(() => registry.register({ name, policy: 'observe', handler: () => 'another' }), /already registered/, name);
    assert.equal(registry.tools.get(name), own, name);
  }
});

test("the context of a chat answering someone outside leaves out the bot's private memory", () => {
  const input = {
    name: 'Molly',
    home: '/h/molly',
    soul: 'Be kind.',
    memory: '- 2026-12-01 the owner banks at Fjord',
  };
  const outside = botBlock({ ...input, chatRole: 'ask' });
  assert.doesNotMatch(outside, /Fjord/);
  assert.match(outside, /Be kind\./);
  assert.match(outside, /not shared in a conversation with someone outside/);
  assert.doesNotMatch(outside, /Write what you learned to MEMORY\.md/);
  assert.match(outside, /only bot_item_list, bot_item_show, bot_item_comment/);
  for (const chatRole of ['home', 'side', 'group']) assert.match(botBlock({ ...input, chatRole }), /Fjord/, chatRole);
  // a worker is given neither the memory nor SOUL.md of the bot that started it
  const worker = botBlock({ ...input, chatRole: 'worker', itemNumber: 2, items: [{ number: 2, status: 'working', title: 'Fix login' }] });
  assert.doesNotMatch(worker, /Fjord|Be kind/);
  assert.match(worker, /Fix login/);
});
