// A switch keeps the chat's permission: the target's row at the same level, else the nearest lower one (never riskier), and Auto's switch
// settles with the same divider as a manual one (electron/session/switchPermission.cjs, controllerSwitch.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { message, setup } from './support/acp-switch-world.ts';

const OPENCODE_MODES = {
  currentModeId: 'mopilot-ask',
  availableModes: [
    { id: 'plan', name: 'plan' },
    { id: 'build', name: 'build' },
    { id: 'mopilot-ask', name: 'mopilot-ask' },
    { id: 'mopilot-full', name: 'mopilot-full' },
  ],
};
const modeOf = (s: any) => s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId;
const toasts = (s: any) => s.events.filter((e: any) => e.kind === 'toast').map((e: any) => e.text);

test("a Claude chat whose live session is in Full access lands on opencode's Full row though its saved config says nothing", async (t) => {
  const s = setup(t, { modes: OPENCODE_MODES, livePermission: 'bypassPermissions' });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(s), 'mopilot-full');
  assert.deepEqual(toasts(s), []);
});

test("a target without the chat's row lands on the nearest lower one and says so; a lone read-only row is not exceeded", async (t) => {
  const asks = {
    currentModeId: 'mopilot-ask',
    availableModes: [
      { id: 'mopilot-ask', name: 'a' },
      { id: 'plan', name: 'p' },
    ],
  };
  const full = setup(t, { modes: asks, livePermission: 'full-access' });
  await full.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await full.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(full), 'mopilot-ask');
  assert.match(toasts(full).join(), /Full access isn't on .*; using Ask/);
  // Approve for me falls to Ask, never up to Full
  const auto = setup(t, { modes: OPENCODE_MODES, livePermission: 'auto' });
  await auto.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await auto.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(auto), 'mopilot-ask');
  assert.match(toasts(auto).join(), /Approve for me isn't on .*; using Ask/);
  // a mode the session lists only as the agent's own, or nothing at or below the row, changes nothing
  const only = setup(t, { modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'p' }] }, livePermission: 'full-access' });
  await only.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await only.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(only), 'plan');
});

test('a live session in plan falls back to the saved permission; an unknown one carries nothing; a basic chat in an agent mode carries nothing', async (t) => {
  const planned = setup(t, { modes: OPENCODE_MODES, livePermission: 'plan' });
  await planned.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await planned.chats.patchMeta('chat', { config: { permission: 'full-access' } });
  await planned.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(planned), 'mopilot-full');
  // from opencode's build agent: nothing is carried to Claude
  const agent = setup(t, { modes: OPENCODE_MODES });
  await agent.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  await agent.host.setMode(agent.controller.ref('chat').key, 'build');
  await agent.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  assert.equal(agent.chats.record('chat').meta?.config?.permission, undefined);
  // from opencode's ask row: Claude's chat stays on Ask
  const ask = setup(t, { modes: OPENCODE_MODES });
  await ask.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  await ask.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  assert.equal(ask.chats.record('chat').meta.config.permission, 'default');
});

test('a harness change Auto records settles like a manual switch: the same divider in the chat', async (t) => {
  const manual = setup(t);
  await manual.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  const expected = (await manual.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' })).note;
  const auto = setup(t);
  await auto.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  // the router's step before the message (autoRoute/service.cjs) writes the pending switch the controller then settles
  auto.controller.beforeStart = async ({ chatId }: any) => {
    auto.state.patch(chatId, {
      pendingSwitch: { harness: 'acp:opencode', model: '', mode: 'auto', goal: null, multiAgent: false, account: null },
    });
  };
  await auto.controller.send('chat', message('turn'), null, true);
  const start = auto.events.find((e) => e.kind === 'turnStarting' && e.note?.kind === 'switch');
  assert.equal(start.note.text, expected.text);
  assert.match(start.note.text, /^Claude Code → /);
});

test('a Read-only chat never lands on a riskier row: a target with only Ask and Full rows keeps its own mode, and says nothing', async (t) => {
  const noPlan = { currentModeId: 'mopilot-ask', availableModes: OPENCODE_MODES.availableModes.filter((m) => m.id !== 'plan') };
  const s = setup(t, { modes: noPlan, livePermission: 'read-only' });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(modeOf(s), 'mopilot-ask');
  assert.deepEqual(toasts(s), []);
});

test('a lowered row is said with the harness id when the target has no display name', async (t) => {
  const asks = {
    currentModeId: 'mopilot-ask',
    availableModes: [{ id: 'mopilot-ask', name: 'a' }],
  };
  const s = setup(t, { modes: asks, livePermission: 'full-access', unlabeled: true });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.deepEqual(toasts(s), ["Full access isn't on opencode; using Ask"]);
});

test('an agent in its plan mode because of the Plan switch carries the access Plan goes back to, not Read-only', async (t) => {
  const s = setup(t, { modes: OPENCODE_MODES });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  const key = s.controller.ref('chat').key;
  // as opencode declares it: a `mode` config option, left in `plan` by the Plan switch, which remembers what to go back to
  const chat = s.host.chats.get(key);
  const options = ['plan', 'build', 'mopilot-ask', 'mopilot-full'].map((value) => ({ value, name: value }));
  chat.state = { configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'plan', options }] };
  chat.planBefore = { via: 'config', configId: 'mode', value: 'mopilot-ask' };
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  assert.equal(s.chats.record('chat').meta.config.permission, 'default');
});

test("codex-acp's separate plan option never stands for its access: a Read-only chat in Plan stays Read-only", async (t) => {
  const modes = {
    currentModeId: 'read-only',
    availableModes: ['read-only', 'agent', 'agent-full-access'].map((id) => ({ id, name: id })),
  };
  const s = setup(t, {
    modes: OPENCODE_MODES,
    anchors: { 'read-only': 'readOnly', agent: 'ask', 'agent-full-access': 'full' },
    plan: { configOption: 'collaboration_mode', value: 'plan' },
  });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  const chat = s.host.chats.get(s.controller.ref('chat').key);
  const plan = { id: 'collaboration_mode', type: 'select', currentValue: 'plan', options: [{ value: 'default' }, { value: 'plan' }] };
  chat.state = { modes, configOptions: [plan] };
  chat.planBefore = { via: 'config', configId: 'collaboration_mode', value: 'default' };
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  assert.equal(s.chats.record('chat').meta.config?.permission, 'read-only');
});
