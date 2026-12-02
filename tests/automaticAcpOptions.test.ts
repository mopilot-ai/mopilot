// Automatic model and thought-level options on basic (ACP) harnesses: main records them without the agent, and a pick pins again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const { AcpHost } = require('../electron/harness/acp.cjs');
const { setAutomatic, announceSession } = require('../electron/harness/acp/settings.cjs');

test('the ACP host records Automatic without the agent, and a later pick pins the option again', async () => {
  const events: any[] = [];
  const records: any[] = [];
  const chat: any = {
    key: 'acp:opencode:chat',
    sessionId: 's',
    state: { configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'a' }], automatic: ['other'] },
    agent: { request: async () => ({}) },
  };
  const host: any = {
    chats: new Map([[chat.key, chat]]),
    now: () => 1,
    items: { append: (_k: string, r: any) => records.push(r) },
    emitEvent: (e: any) => events.push(e),
    assertChatCurrent() {},
    quirksOf: () => ({}),
    live: async () => chat,
  };
  await setAutomatic(host, chat.key, 'model');
  assert.deepEqual(chat.state.automatic, ['other', 'model']);
  assert.deepEqual(events.at(-1), { key: chat.key, kind: 'state', state: { automatic: ['other', 'model'] } });
  await AcpHost.prototype.setConfigOption.call(host, chat.key, 'model', 'b');
  assert.deepEqual(chat.state.automatic, ['other']);
  assert.deepEqual(events.at(-1).state.automatic, ['other']);
  assert.deepEqual(
    records.map((r) => [r.configId, r.value]),
    [
      ['model', null],
      ['model', 'b'],
    ],
  );
  // a chat whose session is not open: only its transcript records it
  await setAutomatic(host, 'acp:opencode:closed', 'model');
  assert.equal(records.length, 3);
  assert.equal(events.length, 2);
});

test('a window picking Automatic reaches main as a null value: recorded, never sent to the agent', async () => {
  const { register } = require('../electron/harness/acp/ipc.cjs');
  const handlers: Record<string, any> = {};
  const records: any[] = [];
  const set: any[] = [];
  const host: any = Object.assign(new EventEmitter(), {
    chats: new Map(),
    now: () => 2,
    items: { append: (key: string, r: any) => records.push([key, r]) },
    emitEvent() {},
    setConfigOption: async (...a: any[]) => set.push(a),
  });
  register({ handle: (ch: string, fn: any) => (handlers[ch] = fn) }, host, { broadcast() {}, onPermission() {}, items: {} });
  await handlers['acp:setConfigOption']({}, 'acp:gemini:c', 'model', null);
  await handlers['acp:setConfigOption']({}, 'acp:gemini:c', 'model', 'pro');
  assert.deepEqual(records, [['acp:gemini:c', { t: 'config', configId: 'model', value: null, at: 2 }]]);
  assert.deepEqual(set, [['acp:gemini:c', 'model', 'pro']]);
});

test('an opened session is announced, then which of its options the chat leaves Automatic', () => {
  const events: any[] = [];
  const host = { emitEvent: (e: any) => events.push(e) };
  announceSession(host, { key: 'k', state: { configOptions: [], automatic: ['model'] } }, { sessionId: 's', fresh: true });
  announceSession(host, { key: 'k', state: null }, { sessionId: 's' });
  assert.deepEqual(events, [
    { key: 'k', kind: 'session', sessionId: 's', fresh: true, configOptions: [], automatic: ['model'] },
    { key: 'k', kind: 'state', state: { automatic: ['model'] } },
    { key: 'k', kind: 'session', sessionId: 's' },
    { key: 'k', kind: 'state', state: { automatic: [] } },
  ]);
});

test('a message’s own model on an Automatic option runs that turn and leaves the chat Automatic; a pinned option keeps the pick', async () => {
  const { applyInitialConfig } = require('../electron/harness/acp/initialConfig.cjs');
  const records: any[] = [];
  const chat: any = {
    key: 'acp:qwen:c',
    harness: 'qwen',
    state: {
      automatic: ['model'],
      configOptions: [
        { id: 'model', category: 'model', type: 'select', currentValue: 'a', options: [{ value: 'a' }, { value: 'b' }] },
        { id: 'think', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] },
      ],
    },
  };
  const host: any = {
    chats: new Map([[chat.key, chat]]),
    now: () => 3,
    label: () => 'Qwen',
    assertChatCurrent() {},
    emitEvent() {},
    items: { append: (_k: string, r: any) => records.push([r.configId, r.value]) },
    async setConfigOption(_key: string, configId: string, value: unknown) {
      records.push([configId, value]);
      chat.state.automatic = chat.state.automatic.filter((id: string) => id !== configId);
    },
  };
  await applyInitialConfig(host, chat, { model: 'b', effort: 'high' });
  assert.deepEqual(records, [
    ['model', 'b'],
    ['model', null],
    ['think', 'high'],
  ]);
  assert.deepEqual(chat.state.automatic, ['model']);
});

test('MoMo’s isolated chats are never made Automatic', async () => {
  const records: any[] = [];
  const host: any = {
    chats: new Map([['k', { isolated: true, state: {} }]]),
    now: () => 0,
    items: { append: (...a: any[]) => records.push(a) },
  };
  await assert.rejects(setAutomatic(host, 'k', 'model'), /keep their own settings/);
  assert.deepEqual(records, []);
});

test('Automatic chosen while settings are set again on the session keeps the state they write to', async () => {
  const state: any = { configOptions: [] };
  const chat: any = { state };
  const host: any = { chats: new Map([['k', chat]]), now: () => 0, items: { append() {} }, emitEvent() {} };
  await setAutomatic(host, 'k', 'model');
  assert.equal(chat.state, state);
  assert.deepEqual(state.automatic, ['model']);
});
