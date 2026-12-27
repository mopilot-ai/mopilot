// Opening MCP Apps in main: what a server is told, what a harness's completed item reaches, and what retires a chat's cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { UI_MIME } from '../shared/mcpApps.mjs';

const require = createRequire(import.meta.url);
const bridge = require('../electron/platform/mcpApps.cjs');
const { openMcpApps } = require('../electron/mcpApps/wiring.cjs');
const { addHook } = require('../electron/session/hookChain.cjs');
const { register } = require('../electron/app/ipc/mcpApps.cjs');

test('until main opens the cards, nothing is declared and nothing is observed', () => {
  assert.equal(bridge.drawsCards(), false);
  assert.deepEqual(bridge.declaredCapability(), {});
  bridge.observeItem('c', 't', { id: 'x' });
  bridge.noteStructured({ type: 'user', mcp_meta: { structured_content: {} }, message: { content: [{ type: 'tool_result' }] } });
});

test('opened, it declares the extension, follows the chats and forgets a deleted one', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-wire-'));
  const upstreams = Object.assign(new EventEmitter(), {
    get: () => ({ status: 'ready', epoch: 1, server: { name: 'demo', launch: {} }, tools: [] }),
    read: async () => [{ mimeType: UI_MIME, text: '<p/>' }],
  });
  const sent: unknown[] = [];
  const live: any = {
    gateway: { upstreams },
    controller: {
      ref: (id: string) => {
        if (id === 'unknown') throw new Error('no chat');
        return { kind: 'claude', id: `n-${id}`, key: `n-${id}` };
      },
      remote: { owns: (id: string) => id === 'machine' },
      isSubagentCall: (_c: string, id: string) => id === 'sub',
      requestThread: (t: string) => (t === 'child' ? 'parent' : t),
    },
    chats: {
      records: new Map([
        ['chat', {}],
        ['temp', {}],
      ]),
    },
    chatDeletion: { isDeleted: () => false, onDeleted: () => {} },
    codex: { meta: new Map([['n-temp', { ephemeral: true }]]) },
  };
  const service = openMcpApps({
    live,
    userData,
    broadcastAll: (...a: unknown[]) => sent.push(a),
    gateway: live.gateway,
    permission: () => 'default',
    addHook,
  });
  live.mcpApps = service;
  assert.equal(bridge.drawsCards(), true);
  assert.ok(Object.keys(bridge.declaredCapability().extensions).length);
  const answer = (chatId: string, body: string) =>
    upstreams.emit('appAnswer', { chatId, key: 'k', epoch: 1, tool: { name: 'show', ui: 'ui://d/x' }, args: {}, answer: {}, body });
  const item = (id: string, body: string) => ({ type: 'dynamicToolCall', id, status: 'completed', result: { content: body } });
  const settle = () => new Promise((go) => setImmediate(go));
  for (const chatId of ['chat', 'temp', 'machine', 'unknown']) {
    answer(chatId, `B-${chatId}`);
    bridge.observeItem(chatId, 't', item('c1', `B-${chatId}`));
  }
  await settle();
  assert.deepEqual(sent[0], ['mcpApps:changed', { chatId: 'chat' }]);
  assert.equal(service.list('chat').length, 1);
  assert.equal(service.list('temp').length, 1);
  assert.equal(service.list('unknown').length, 1);
  assert.equal(service.list('machine').length, 0);
  assert.equal(fs.readdirSync(path.join(userData, 'mcp-apps')).length, 1, 'only the kept chat is on disk');
  for (const [id, thread] of [
    ['sub', 'parent'],
    ['c2', 'child'],
  ]) {
    answer('chat', `B-${id}`);
    bridge.observeItem('chat', 't', item(id, `B-${id}`), thread);
  }
  bridge.observeItem('chat', 't', null);
  await settle();
  assert.equal(service.list('chat').length, 1);
  answer('chat', 'late');
  live.controller.onFinished({ chatId: 'chat' });
  assert.equal(service.queue.filter((e: any) => e.body === 'late').length, 0);
  const note = (content: unknown, type = 'user') =>
    bridge.noteStructured({ type, mcp_meta: { structured_content: { n: 1 } }, message: { content } });
  note([{ type: 'tool_result', tool_use_id: 'tu' }]);
  note('text');
  note([{ type: 'text' }]);
  note([], 'assistant');
  bridge.noteStructured(undefined);
  assert.deepEqual([...service.structured.keys()], ['tu']);
  live.chatDeletion.onDeleted({ chatId: 'chat' });
  assert.equal(service.list('chat').length, 0);
  // a window that goes takes its questions with it
  require('../electron/mcpApps/page.cjs').pages.releaseOwner(4);
  assert.equal(service.calls.reloads.get(4), 1);
});

test('without a controller or deletion service it still opens', () => {
  const upstreams = new EventEmitter();
  const service = openMcpApps({
    live: { gateway: { upstreams } },
    userData: os.tmpdir(),
    broadcastAll: () => {},
    gateway: { upstreams },
    permission: () => null,
    addHook,
  });
  assert.ok(service);
  assert.equal(service.chat.ref('x'), null);
  assert.equal(service.chat.remote('x'), false);
  assert.equal(service.chat.subagent('x', 'c', 't'), true);
  assert.equal(service.chat.subagent('x', 'c'), false);
  assert.equal(service.store.isEphemeral('x'), true);
  assert.equal(service.store.isDeleted('x'), false);
});

test('the bridge and its types name the same calls', async () => {
  const bridged = require('../electron/bridge/mcpApps.cjs');
  await import('../src/lib/native/mcpApps.ts');
  assert.deepEqual(Object.keys(bridged), ['list', 'open', 'close', 'retry', 'read', 'call', 'answer', 'withdraw', 'onChanged']);
});

test('a window names only chat, turn and call; with no cards open every request is a plain no', async () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  const asked: any[] = [];
  const live: any = { mcpApps: null };
  register({ handle: (c: string, f: any) => handlers.set(c, f) }, { live });
  const call = (channel: string, ...args: any[]) => handlers.get(channel)?.({ sender: { id: 4 } }, ...args);
  assert.deepEqual(await call('mcpApps:list', 'chat'), []);
  assert.deepEqual(await call('mcpApps:open', 'chat', 't', 'c'), { ok: false });
  assert.equal(await call('mcpApps:close', 'u'), undefined);
  assert.equal(await call('mcpApps:withdraw', 'u'), undefined);
  for (const channel of ['retry', 'read', 'call', 'answer'])
    assert.deepEqual(await call(`mcpApps:${channel}`, 'chat', 't', 'c'), { ok: false });
  live.mcpApps = new Proxy(
    {},
    {
      get:
        (_t, name) =>
        (...a: any[]) => (asked.push([name, ...a]), name),
    },
  );
  assert.equal(call('mcpApps:list', 'chat'), 'list');
  assert.deepEqual(call('mcpApps:list', 3), []);
  for (const [channel, args] of [
    ['open', ['chat', 't', 'c']],
    ['close', ['u']],
    ['retry', ['chat', 't', 'c']],
    ['read', ['chat', 't', 'c', 'ui://a']],
    ['call', ['chat', 't', 'c', 'move', {}]],
    ['answer', ['id', 'once']],
    ['withdraw', ['id']],
  ] as const)
    call(`mcpApps:${channel}`, ...args);
  assert.deepEqual(asked[1], ['open', 'chat', 't', 'c', 4]);
  // a call carries its window: its questions go with it
  assert.deepEqual(asked[5], ['call', 'chat', 't', 'c', 'move', {}, 4]);
  assert.deepEqual(asked.at(-1), ['withdraw', 'id']);
});
