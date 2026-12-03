// The tool scope's refusal branches: off, no owner, a coding chat, a handler with no args, and a plain error that keeps its own message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

function tools(service: any, owner: (ctx: any) => string | null = (ctx) => ctx.chatId) {
  const registry = new Registry();
  registerMollyTools(registry, { service, owner });
  return registry;
}

test('a call while the feature is off or outside a bot chat is refused', async () => {
  const call = (registry: any, name: string, args: any, ctx: any) => {
    try {
      registry.tools.get(name).handler(args, ctx);
    } catch (error: any) {
      return error.code;
    }
    return null;
  };
  const off = tools({ enabled: false, botOfChat: () => 'b' });
  assert.equal(call(off, 'bot_item_list', {}, { chatId: 'c' }), 'off');

  const noOwner = tools({ enabled: true, botOfChat: () => 'b' }, () => null);
  assert.equal(call(noOwner, 'bot_item_list', {}, { chatId: 'c' }), 'not_bot');
  const notBot = tools({ enabled: true, botOfChat: () => null });
  assert.equal(call(notBot, 'bot_item_list', {}, { chatId: 'c' }), 'not_bot');
});

test('a tool with no arguments passes an empty object, and an ask without a recommendation stays null', async () => {
  const seen: any[] = [];
  const service = {
    enabled: true,
    botOfChat: () => 'b1',
    list: () => [],
    updateItem: (...args: any[]) => {
      seen.push(args);
      return { ok: true };
    },
  };
  const registry = tools(service);
  const listed = await registry.invoke('c', 's', 'bot_list');
  assert.equal(registry.tools.get('bot_list').handler(null, { chatId: 'c' }).length, 0);
  assert.equal(listed.ok, true);
  const updated = await registry.invoke('c', 's', 'bot_item_update', { number: 1, ask: 'Which?', options: ['A'] });
  assert.equal(updated.ok, true);
  assert.equal(seen[0][2].ask.recommended, null);
});

test('a handler error with no code keeps its own message', async () => {
  const service = {
    enabled: true,
    botOfChat: () => 'b1',
    updateSoul: () => {
      throw new Error('A SOUL.md needs words.');
    },
  };
  const registry = tools(service);
  const result = await registry.invoke('c', 's', 'bot_soul_update', { text: '  ' });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /A SOUL\.md needs words/);
});

test('a plain value from a tool is returned as JSON text', async () => {
  const service = { enabled: true, botOfChat: () => 'b1', suggest: () => ({ id: 's1' }) };
  const registry = tools(service);
  const result = await registry.invoke('c', 's', 'bot_suggest', { text: 'Idea' });
  assert.equal(result.ok, true);
  assert.equal(result.content[0].text, '{"id":"s1"}');
});
