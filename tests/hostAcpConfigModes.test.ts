// An ACP agent that declares its modes only as a setting (opencode, Kimi): both ways a machine chat changes its mode (`chat.permit`, `chat.setMode`) set that setting, so the lane follows it; the checks and the isolated chat's pin hold on that path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
// @ts-ignore: plain ESM without declarations
import { createAcpControls } from '../host/src/chatAcpControls.mjs';

const require = createRequire(import.meta.url);
const { guardSetting } = require('../electron/harness/acp/isolation.cjs');
const { opencodeIsolation } = require('../electron/harness/quirks/opencodeIsolation.cjs');
const { quirks: quirksOf } = require('../electron/harness/quirks/index.cjs');

const configState = {
  configOptions: [
    {
      id: 'mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: ['build', 'plan', 'mopilot-ask', 'momo'].map((value) => ({ value, name: value })),
    },
  ],
};

function host(state: unknown, isolated = false) {
  const asked: unknown[][] = [];
  const chat = { state, isolated };
  const acpHost = {
    quirksOf,
    live: async () => chat,
    ensure: async () => chat,
    setMode: async (_: string, modeId: string) => void asked.push(['mode', modeId]),
    setConfigOption: async (_: string, configId: string, value: unknown) => {
      guardSetting(chat, opencodeIsolation.mode, { configId, value });
      asked.push(['config', configId, value]);
    },
  };
  const told: unknown[] = [];
  const controls = createAcpControls({
    acpHost,
    isAcp: () => true,
    refOf: (chatId: string) => ({ kind: 'acp:opencode', key: chatId }),
    publish: (_: string, patch: unknown) => void told.push(patch),
    noteMode: () => undefined,
    dataDir: os.tmpdir(),
  });
  return { controls, asked, told };
}

test('a permission pick and a mode of a setting-only agent set the setting; a new chat’s too', async () => {
  const h = host(configState);
  await h.controls.setPermission({ chatId: 'c', value: 'read-only' });
  await h.controls.setPermission({ chatId: 'c', value: 'default', open: true });
  await h.controls.setMode({ chatId: 'c', modeId: 'build' });
  assert.deepEqual(h.asked, [
    ['config', 'mode', 'plan'],
    ['config', 'mode', 'mopilot-ask'],
    ['config', 'mode', 'build'],
  ]);
  assert.deepEqual(h.told, [{ permission: 'read-only' }, { permission: 'default' }, { permission: null }]);
});

test('a mode the setting does not offer is refused before the agent is asked', async () => {
  const h = host(configState);
  await assert.rejects(h.controls.setMode({ chatId: 'c', modeId: 'yolo' }), (e: any) => e.code === 'mode_unavailable');
  assert.deepEqual(h.asked, []);
});

test('an agent with a modes list, and one that said nothing, are set by session mode as before', async () => {
  for (const state of [{ modes: { currentModeId: 'build', availableModes: [{ id: 'build' }, { id: 'plan' }] } }, undefined]) {
    const h = host(state);
    await h.controls.setMode({ chatId: 'c', modeId: 'plan' });
    await h.controls.setPermission({ chatId: 'c', value: 'read-only' });
    assert.deepEqual(h.asked, [
      ['mode', 'plan'],
      ['mode', 'plan'],
    ]);
  }
});

test('an isolated chat keeps its own mode on the setting path too', async () => {
  const h = host(configState, true);
  await assert.rejects(h.controls.setMode({ chatId: 'c', modeId: 'build' }), /MoMo's chats keep their own mode/);
  await assert.rejects(h.controls.setPermission({ chatId: 'c', value: 'read-only' }), /MoMo's chats keep their own mode/);
  await h.controls.setMode({ chatId: 'c', modeId: opencodeIsolation.mode.value });
  assert.deepEqual(h.asked, [['config', 'mode', 'momo']]);
});

test('an agent that fails without saying why, a setting with no name and the anchors an agent maps are said too', async () => {
  const h = host({ configOptions: [...configState.configOptions, { id: 'effort', type: 'select', options: [{ value: 'low' }] }] });
  await assert.rejects(h.controls.setConfig({ chatId: 'c', configId: 'effort', value: 'max' }), /does not offer max for effort/);
  assert.deepEqual(h.controls.anchorsOf('opencode'), ['default', 'read-only', 'full-access']);
  const broken = createAcpControls({
    acpHost: { quirksOf, live: async () => Promise.reject('gone') },
    isAcp: () => true,
    refOf: (chatId: string) => ({ kind: 'acp:opencode', key: chatId }),
    publish: () => undefined,
    noteMode: () => undefined,
    dataDir: os.tmpdir(),
  });
  await assert.rejects(broken.setPermission({ chatId: 'c', value: 'default' }), /could not change its mode/);
});
