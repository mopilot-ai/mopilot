// ACP selection persistence: model-before-effort ordering in applySettings/configure and syncing active/switched ACP selections into basicDefaults.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeStore, stubStore } from './support/stubs.ts';

const require = createRequire(import.meta.url);
const { applySettings } = require('../electron/harness/acp/settings.cjs');
const { switchAdapter } = require('../electron/session/switchAdapters.cjs');

const store = fakeStore<any>({ prefs: { basicDefaults: {} }, momoModels: {} });
let nativeId = 'acp:opencode:c1';
let sessionState: any = { acp: null, pendingSwitch: null };
const prefWrites: any[] = [];

stubStore({
  getState: store.get,
  setPrefs: (p: any) => {
    prefWrites.push(p);
    store.set((s: any) => ({ prefs: { ...s.prefs, ...p } }));
  },
  useStore: (sel: any) => sel(store.get()),
  nativeOf: () => nativeId,
});
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    sessionOf: () => sessionState,
    useSessionField: (_id: any, pick: any) => pick(sessionState),
    loadSession: async () => sessionState,
    flushSessionPatches: () => undefined,
  },
});
const { rememberAcpSelection } = await import('../src/session/acpRemember.ts');

beforeEach(() => {
  prefWrites.length = 0;
  nativeId = 'acp:opencode:c1';
  sessionState = { acp: null, pendingSwitch: null };
  store.set({ prefs: { basicDefaults: {} }, momoModels: {} });
});

test('applySettings applies model before thought_level so model-dependent effort options succeed regardless of key order', async () => {
  const calls: Array<{ configId: string; value: unknown }> = [];
  const defaultOptions = () => [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'opencode/big-pickle',
      options: [
        { value: 'opencode/big-pickle', name: 'Big Pickle' },
        { value: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
      ],
    },
    {
      id: 'thought_level',
      name: 'Thinking',
      category: 'thought_level',
      type: 'select',
      currentValue: 'off',
      options: [{ value: 'off', name: 'Off' }],
    },
  ];
  const sonnetOptions = (effort = 'medium') => [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'anthropic/claude-sonnet-4',
      options: [
        { value: 'opencode/big-pickle', name: 'Big Pickle' },
        { value: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
      ],
    },
    {
      id: 'thought_level',
      name: 'Thinking',
      category: 'thought_level',
      type: 'select',
      currentValue: effort,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  ];
  const appended: any[] = [];
  const host = {
    assertChatCurrent: () => undefined,
    items: {
      readAsync: async () => [],
      append: (_key: string, rec: any) => appended.push(rec),
    },
    now: () => 1000,
  };
  const chat: any = {
    key: 'acp:opencode:c1',
    sessionId: 's1',
    state: { modes: null, configOptions: defaultOptions() },
    agent: {
      request: async (method: string, params: any) => {
        assert.equal(method, 'session/set_config_option');
        calls.push({ configId: params.configId, value: params.value });
        if (params.configId === 'model' && params.value === 'anthropic/claude-sonnet-4') {
          return { configOptions: sonnetOptions('medium') };
        }
        if (params.configId === 'thought_level') {
          return { configOptions: sonnetOptions(params.value) };
        }
        throw new Error(`unexpected ${params.configId}=${params.value}`);
      },
    },
  };
  // effort key appears BEFORE model key in saved defaults
  const failed = await applySettings(host, chat, {
    config: { thought_level: 'high', model: 'anthropic/claude-sonnet-4' },
  });
  assert.deepEqual(failed, []);
  assert.deepEqual(calls, [
    { configId: 'model', value: 'anthropic/claude-sonnet-4' },
    { configId: 'thought_level', value: 'high' },
  ]);
  assert.equal(chat.state.configOptions.find((o: any) => o.id === 'model').currentValue, 'anthropic/claude-sonnet-4');
  assert.equal(chat.state.configOptions.find((o: any) => o.id === 'thought_level').currentValue, 'high');
});

test('switchAdapters ACP configure applies model before dependent options', async () => {
  const order: string[] = [];
  const adapter = switchAdapter('acp:opencode');
  const chat = {
    key: 'acp:opencode:s1',
    state: {
      configOptions: [
        { id: 'thought_level', category: 'thought_level', type: 'select', options: [{ value: 'high', name: 'High' }] },
        { id: 'model', category: 'model', type: 'select', options: [{ value: 'anthropic/claude-sonnet-4', name: 'Sonnet 4' }] },
      ],
    },
  };
  const runner = {
    acpHost: {
      ensure: async () => chat,
      setConfigOption: async (_key: string, configId: string) => void order.push(configId),
      history: async () => [],
    },
    toast: () => undefined,
    label: () => 'opencode',
  };
  await adapter.start(runner, '/repo', null, () => undefined, 'c1', 'acp:opencode', {
    thought_level: 'high',
    model: 'anthropic/claude-sonnet-4',
  });
  assert.deepEqual(order, ['model', 'thought_level']);

  // Session without configOptions reports missed config values cleanly without throwing
  const toasts: any[] = [];
  const bareRunner = {
    ...runner,
    acpHost: { ...runner.acpHost, ensure: async () => ({ key: 'acp:opencode:s2', state: {} }) },
    toast: (...a: any[]) => toasts.push(a),
  };
  await adapter.start(bareRunner, '/repo', null, () => undefined, 'c2', 'acp:opencode', { model: 'openai/gpt-5' });
  assert.equal(toasts.length, 1);
});

test('rememberAcpSelection syncs live ACP model, effort, Automatic null, and mode while preserving other harnesses (W1)', () => {
  store.set({
    prefs: { basicDefaults: { kimi: { config: { model: 'k2' } } } },
    momoModels: {},
  });
  sessionState = {
    pendingSwitch: null,
    acp: {
      key: 'acp:opencode:c1',
      modes: null,
      automatic: ['thought_level'],
      configOptions: [
        { id: 'model', category: 'model', type: 'select', currentValue: 'anthropic/claude-sonnet-4', options: [] },
        { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: 'medium', options: [] },
        {
          id: 'mode',
          category: 'mode',
          type: 'select',
          currentValue: 'mopilot-full',
          options: [
            { value: 'mopilot-ask', name: 'Ask' },
            { value: 'mopilot-full', name: 'Full' },
          ],
        },
        { id: 'web', type: 'boolean', currentValue: true },
      ],
    },
  };
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults, {
    kimi: { config: { model: 'k2' } },
    opencode: {
      mode: 'mopilot-full',
      config: { model: 'anthropic/claude-sonnet-4', thought_level: null, web: true },
    },
  });
  // Idempotent when nothing changed: no extra pref write
  const writes = prefWrites.length;
  rememberAcpSelection('c1', 'acp:opencode');
  assert.equal(prefWrites.length, writes);
});

test('rememberAcpSelection overlays pendingSwitch and switchedConfig fallback without losing picked model during switch race', () => {
  // Switch already cleared pendingSwitch before live session.acp arrived; switchedConfig carries the pick
  nativeId = 'codex:old';
  sessionState = { pendingSwitch: null, acp: null };
  rememberAcpSelection('c1', 'acp:opencode', { model: 'openai/gpt-5' });
  assert.deepEqual(store.get().prefs.basicDefaults.opencode, { config: { model: 'openai/gpt-5' } });

  // Pending queued switch into acp:opencode overlays its config
  sessionState = { pendingSwitch: { harness: 'acp:opencode', config: { model: 'anthropic/claude-opus-4' } }, acp: null };
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults.opencode, { config: { model: 'anthropic/claude-opus-4' } });
});

test('rememberAcpSelection ignores stale segment state (B4), MoMo chats, different switch targets, non-ACP kinds, and empty state', () => {
  store.set({
    prefs: { basicDefaults: { opencode: { config: { model: 'saved/model' } } } },
    momoModels: {},
  });
  // Stale acp.key belonging to an older segment
  sessionState = {
    pendingSwitch: null,
    acp: {
      key: 'acp:opencode:older',
      configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'stale/model', options: [] }],
    },
  };
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults.opencode, { config: { model: 'saved/model' } });

  // Different pendingSwitch target
  sessionState = {
    pendingSwitch: { harness: 'codex' },
    acp: {
      key: 'acp:opencode:c1',
      configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'other/model', options: [] }],
    },
  };
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults.opencode, { config: { model: 'saved/model' } });

  // MoMo-pinned chat
  store.set((s: any) => ({ ...s, momoModels: { c1: { harness: 'acp:opencode' } } }));
  sessionState.pendingSwitch = null;
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults.opencode, { config: { model: 'saved/model' } });

  // Non-ACP kind and malformed acp:
  rememberAcpSelection('c1', 'codex');
  rememberAcpSelection('c1', 'acp:');
  assert.equal(prefWrites.length, 0);

  // Mode-only session with no configOptions, no automatic array, and initially undefined basicDefaults
  store.set({ prefs: {}, momoModels: {} });
  nativeId = 'acp:opencode:c1';
  sessionState = {
    pendingSwitch: null,
    acp: {
      key: 'acp:opencode:c1',
      modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'Plan' }] },
    },
  };
  rememberAcpSelection('c1', 'acp:opencode');
  assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { mode: 'plan' } });
});
