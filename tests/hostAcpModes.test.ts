// An ACP agent's modes and settings on a machine chat (feature `acpModes`): the wire declaration, the lane that tells every client what the agent advertises now, the Host's checks before it sets one, and the harness row that carries what it last advertised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpLane, boundedModes, boundedOptions } from '../host/src/chatAcpState.mjs';
// @ts-ignore: plain ESM without declarations
import { chatStateOf } from '../host/src/chatState.mjs';
import { createOwnerRules } from '../host/src/ownerRules.mjs';
// @ts-ignore: plain ESM without declarations
import { createPolicy } from '../host/src/policy.mjs';
import { agentsOf } from '../shared/host/agentReadiness.mjs';
// @ts-ignore: plain ESM without declarations
import { createAcpControls } from '../host/src/chatAcpControls.mjs';
// @ts-ignore: plain ESM without declarations
import chatModesHandlers from '../host/src/methods/chatModes.mjs';
// @ts-ignore: plain ESM without declarations
import { reportedHarness } from '../host/src/harnessState.mjs';
import { ACP_MODES_FEATURE } from '../shared/host/chatModes.mjs';
import { FEATURES, PARSERS, REQUIRES, helloParams, parseParams, requireFeatures } from '../shared/host/schema.mjs';

const controlsOf = (o: { acpHost: unknown; isAcp: (chatId: string) => boolean; ceiling?: () => string; [more: string]: unknown }) =>
  createAcpControls({
    refOf: (chatId: string) => ({ kind: 'acp:fake', key: chatId }),
    noteMode: () => undefined,
    publish: () => undefined,
    dataDir: os.tmpdir(),
    ...o,
  });

const scope = { chatId: 'acp:antigravity:00000000-0000-4000-8000-000000000001', epoch: 1, key: 'key-modes-0001' };
const MODES = {
  currentModeId: 'ask',
  availableModes: [
    { id: 'ask', name: 'Ask' },
    { id: 'plan', name: 'Plan', description: 'think first' },
  ],
};
const EFFORT = {
  id: 'effort',
  name: 'Effort',
  category: 'thought_level',
  type: 'select',
  currentValue: 'low',
  options: [
    { value: 'low', name: 'Low' },
    { value: 'high', name: 'High' },
  ],
};

test('A: the requests take an agent’s own ids and values; anything else is refused and other fields dropped', () => {
  assert.deepEqual(parseParams('chat.setMode', { ...scope, modeId: 'plan', extra: 1 }), { ...scope, modeId: 'plan' });
  for (const [value, want] of [
    ['high', 'high'],
    [3, 3],
    [true, true],
    [null, null],
  ] as const)
    assert.deepEqual(parseParams('chat.setConfigOption', { ...scope, configId: 'effort', value }).value, want);
  for (const modeId of [undefined, 7, '', 'x'.repeat(201), 'a\nb'])
    assert.throws(
      () => parseParams('chat.setMode', { ...scope, modeId }),
      (e: any) => e.code === 'invalid',
      String(modeId),
    );
  for (const value of [undefined, {}, [], 'x'.repeat(501), 'a\u0000', Number.NaN])
    assert.throws(
      () => parseParams('chat.setConfigOption', { ...scope, configId: 'effort', value }),
      (e: any) => e.code === 'invalid',
      String(value),
    );
  assert.throws(
    () => parseParams('chat.setConfigOption', { ...scope, configId: '', value: 1 }),
    (e: any) => e.code === 'invalid',
  );
});

test('A: both methods are declared by their own file, gated on the feature, and an end without it is refused', () => {
  for (const m of ['chat.setMode', 'chat.setConfigOption']) {
    assert.equal(typeof PARSERS[m], 'function');
    assert.deepEqual((REQUIRES as any)[m], ['epoch', 'dedupe', 'family', ACP_MODES_FEATURE]);
  }
  assert.ok(FEATURES.includes(ACP_MODES_FEATURE));
  const without = helloParams().features.filter((f: string) => f !== ACP_MODES_FEATURE);
  assert.throws(
    () => requireFeatures('chat.setMode', { features: without }),
    (e: any) => e.code === 'feature_missing',
  );
});

test('the handlers run the runtime and answer with what was set; a runtime without them says so', async () => {
  const calls: any[] = [];
  const { effects } = chatModesHandlers({
    runtime: { setAcpMode: async (p: any) => void calls.push(['mode', p]), setAcpConfig: async (p: any) => void calls.push(['config', p]) },
  });
  assert.deepEqual(await effects['chat.setMode']({ chatId: 'c', modeId: 'plan' }), { modeId: 'plan' });
  assert.deepEqual(await effects['chat.setConfigOption']({ chatId: 'c', configId: 'effort', value: null }), {
    configId: 'effort',
    value: null,
  });
  assert.equal(calls.length, 2);
  const bare = chatModesHandlers({ runtime: {} }).effects;
  await assert.rejects(bare['chat.setMode']({ chatId: 'c', modeId: 'x' }), (e: any) => e.code === 'unsupported');
  await assert.rejects(bare['chat.setConfigOption']({ chatId: 'c', configId: 'x', value: 1 }), (e: any) => e.code === 'unsupported');
});

test('the lane carries the agent’s modes and settings as it advertises them, and changes only when they change', () => {
  const lane = createAcpLane();
  const first = lane.read({ key: 'k', kind: 'session', modes: MODES, configOptions: [EFFORT] });
  assert.deepEqual(first, { chatId: 'k', patch: { acp: { modes: MODES, configOptions: [EFFORT] } } });
  assert.equal(lane.read({ key: 'k', kind: 'session', modes: MODES, configOptions: [EFFORT] }), null, 'the same again says nothing');
  const moved = lane.read({ key: 'k', kind: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } });
  assert.equal((moved as any).patch.acp.modes.currentModeId, 'plan');
  assert.deepEqual((moved as any).patch.acp.configOptions, [EFFORT], 'the settings stay');
  const set = lane.read({ key: 'k', kind: 'state', state: { configOptions: [{ ...EFFORT, currentValue: 'high' }], automatic: [] } });
  assert.equal((set as any).patch.acp.configOptions[0].currentValue, 'high');
  assert.equal((set as any).patch.acp.modes.currentModeId, 'plan');
  const pushed = lane.read({ key: 'k', kind: 'update', update: { sessionUpdate: 'config_option_update', configOptions: [EFFORT] } });
  assert.equal((pushed as any).patch.acp.configOptions[0].currentValue, 'low');
  const onlyMode = lane.read({ key: 'k', kind: 'state', state: { modes: { currentModeId: 'ask' } } });
  assert.equal((onlyMode as any).patch.acp.modes.availableModes.length, 2, 'a bare current mode keeps the list the agent gave');
  for (const e of [
    null,
    5,
    {},
    { key: 3 },
    { key: 'k', kind: 'turnEnd' },
    { key: 'k', kind: 'update', update: { sessionUpdate: 'agent_message_chunk' } },
    { key: 'k', kind: 'state', state: { automatic: [] } },
    { key: 'k', kind: 'update', update: 7 },
  ])
    assert.equal(lane.read(e), null, JSON.stringify(e));
  assert.equal(lane.read({ key: 'none', kind: 'session' }), null, 'a session that declares nothing');
  // an update before the session said anything is not a list of nothing; a bare state with no list keeps the one known
  assert.equal(lane.read({ key: 'early', kind: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } }), null);
  const bare = lane.read({ key: 'k', kind: 'state', state: { modes: { currentModeId: 'plan', availableModes: [] } } });
  assert.equal((bare!.patch.acp as any).modes.availableModes.length, 2);

  // a chat that switched to an agent that advertises nothing: the lane's old modes are cleared
  assert.deepEqual(lane.read({ key: 'k', kind: 'session' }), { chatId: 'k', patch: { acp: null } });
  assert.equal(lane.read({ key: 'k', kind: 'session' }), null, 'and said once');
  lane.forget('k');
  assert.deepEqual(lane.read({ key: 'k', kind: 'session', modes: MODES })!.patch.acp!.configOptions, undefined);
});

test('the lane remembers a bounded number of chats and bounds what it carries', () => {
  const lane = createAcpLane();
  for (let i = 0; i < 502; i++) lane.read({ key: `c${i}`, kind: 'session', modes: MODES });
  assert.ok(lane.read({ key: 'c0', kind: 'session', modes: MODES }), 'the oldest was forgotten, so its next session is news again');
  const many = Array.from({ length: 80 }, (_, i) => ({ id: `m${i}`, name: 'x'.repeat(600) }));
  const modes = boundedModes({ currentModeId: 'm0', availableModes: [...many, 5, null] });
  assert.equal(modes!.availableModes.length, 50);
  assert.equal(modes!.availableModes[0].name.length, 500);
  assert.equal(boundedModes({ currentModeId: 3, availableModes: [] }), null);
  assert.equal(boundedModes(null), null);
  const opts = boundedOptions(
    Array.from({ length: 40 }, () => ({ id: 'o', options: [[[[[1]]]], { deep: { deeper: { deepest: { x: 1 } } } }] })),
  );
  assert.equal(opts!.length, 30);
  assert.equal(boundedOptions('x'), null);
});

/** An AcpHost stand-in: one live chat with the state the agent advertised. */
function fakeHost(
  state: any = {
    modes: MODES,
    configOptions: [EFFORT, { id: 'mode', category: 'mode', type: 'select', currentValue: 'a', options: [{ value: 'a' }, { value: 'b' }] }],
  },
) {
  const calls: any[] = [];
  const host: any = {
    chats: new Map(),
    quirksOf: () => undefined,
    now: () => 1,
    items: { append: (...a: any[]) => calls.push(['append', ...a]) },
    emitEvent: (...a: any[]) => calls.push(['emit', ...a]),
    live: async () => ({ key: 'c', state }),
    setMode: async (...a: any[]) => calls.push(['setMode', ...a]),
    setConfigOption: async (...a: any[]) => calls.push(['setConfig', ...a]),
  };
  host.chats.set('c', { key: 'c', state });
  return { host, calls };
}
const refusal = (code: string) => (e: any) => e.code === code;

test('setting a mode checks the agent offers it; the agent’s refusal and a missing session are a stated reason', async () => {
  const { host, calls } = fakeHost();
  const controls = controlsOf({ acpHost: host, isAcp: () => true });
  await controls.setMode({ chatId: 'c', modeId: 'plan' });
  assert.deepEqual(calls, [['setMode', 'c', 'plan']]);
  await assert.rejects(controls.setMode({ chatId: 'c', modeId: 'yolo' }), refusal('mode_unavailable'));
  host.setMode = async () => {
    throw new Error('Send a message first');
  };
  await assert.rejects(controls.setMode({ chatId: 'c', modeId: 'plan' }), (e: any) => e.code === 'no_session');
  host.live = async () => {
    throw new Error('Send a message first');
  };
  await assert.rejects(
    controls.setMode({ chatId: 'c', modeId: 'plan' }),
    (e: any) => e.code === 'no_session' && /Send a message first/.test(e.message),
  );
  host.live = async () => ({ key: 'c', state: { modes: MODES } });
  host.setMode = async () => {
    throw 'odd';
  };
  await assert.rejects(
    controls.setMode({ chatId: 'c', modeId: 'plan' }),
    (e: any) => e.code === 'mode_unavailable' && /could not change/.test(e.message),
  );
  // an agent that advertises no list of modes is asked anyway
  const open = controlsOf({ acpHost: fakeHost({}).host, isAcp: () => true });
  await open.setMode({ chatId: 'c', modeId: 'x' });
});

test('Claude Code and Codex chats are refused with the way they do it; a ceiling below Full access keeps the agent’s own modes fixed', async () => {
  const { host } = fakeHost();
  const other = controlsOf({ acpHost: host, isAcp: () => false });
  await assert.rejects(other.setMode({ chatId: 'c', modeId: 'plan' }), refusal('unsupported'));
  await assert.rejects(other.setConfig({ chatId: 'c', configId: 'effort', value: 'high' }), refusal('unsupported'));
  const capped = controlsOf({ acpHost: host, isAcp: () => true, ceiling: () => 'default' });
  await assert.rejects(
    capped.setMode({ chatId: 'c', modeId: 'plan' }),
    (e: any) => e.code === 'policy_refused' && e.details.max === 'default',
  );
  await assert.rejects(capped.setConfig({ chatId: 'c', configId: 'mode', value: 'b' }), refusal('policy_refused'));
  const odd = fakeHost({
    configOptions: [{ id: 'approval', type: 'select', currentValue: 'ask', options: [{ value: 'ask' }, { value: 'always' }] }],
  });
  await assert.rejects(
    controlsOf({ acpHost: odd.host, isAcp: () => true, ceiling: () => 'read-only' }).setConfig({
      chatId: 'c',
      configId: 'approval',
      value: 'always',
    }),
    refusal('policy_refused'),
    'a setting with no category may be the agent’s approval behavior',
  );
  await capped.setConfig({ chatId: 'c', configId: 'effort', value: 'high' });
  const full = controlsOf({ acpHost: host, isAcp: () => true, ceiling: () => 'full-access' });
  await full.setMode({ chatId: 'c', modeId: 'ask' });
});

test('setting a setting checks the agent has it and offers the value; null makes it Automatic', async () => {
  const { host, calls } = fakeHost();
  const controls = controlsOf({ acpHost: host, isAcp: () => true });
  await controls.setConfig({ chatId: 'c', configId: 'effort', value: 'high' });
  assert.deepEqual(calls, [['setConfig', 'c', 'effort', 'high']]);
  await assert.rejects(controls.setConfig({ chatId: 'c', configId: 'nope', value: 1 }), (e: any) => /no such setting/.test(e.message));
  await assert.rejects(controls.setConfig({ chatId: 'c', configId: 'effort', value: 'max' }), (e: any) =>
    /does not offer max for Effort/.test(e.message),
  );
  calls.length = 0;
  await controls.setConfig({ chatId: 'c', configId: 'effort', value: null });
  assert.equal(calls[0][0], 'append', 'Automatic is recorded');
  assert.deepEqual(calls[0].slice(1, 2), ['c']);
  // a non-select setting takes any value the schema allowed
  const free = fakeHost({ configOptions: [{ id: 'flag', type: 'boolean', currentValue: false }] });
  await controlsOf({ acpHost: free.host, isAcp: () => true }).setConfig({ chatId: 'c', configId: 'flag', value: true });
  assert.equal(free.calls[0][0], 'setConfig');
  const none = fakeHost({});
  await assert.rejects(
    controlsOf({ acpHost: none.host, isAcp: () => true }).setConfig({ chatId: 'c', configId: 'x', value: 1 }),
    refusal('mode_unavailable'),
  );
});

test('the harness row carries what the agent last advertised, and offers Plan when it has a plan mode of its own', async () => {
  const deps = (adv: any) => ({
    codex: { models: async () => [] },
    sessions: { modelsOf: () => [], acpOf: () => adv },
    leases: { has: () => false },
    env: { HOME: '/nonexistent' },
  });
  const row: any = await reportedHarness(
    { id: 'antigravity', detected: true, signedIn: true },
    deps({ modes: MODES, configOptions: [EFFORT] }),
  );
  assert.deepEqual(row.acp, { modes: MODES, configOptions: [EFFORT] });
  assert.equal(row.planMode, true);
  const settingOnly: any = await reportedHarness({ id: 'opencode', detected: true, signedIn: true }, deps({ configOptions: [EFFORT] }));
  assert.equal(settingOnly.planMode, undefined, 'a plan that is a setting is not chat.permit plan');
  assert.deepEqual(settingOnly.acp, { configOptions: [EFFORT] });
  const none: any = await reportedHarness({ id: 'opencode', detected: true, signedIn: true }, deps(null));
  assert.equal(none.acp, undefined);
  const missing: any = await reportedHarness({ id: 'opencode', detected: false, signedIn: false }, deps({ modes: MODES }));
  assert.equal(missing.acp, undefined);
  const noPlan: any = await reportedHarness(
    { id: 'x', detected: true, signedIn: true },
    deps({ modes: { currentModeId: 'a', availableModes: [{ id: 'a' }, { name: 'plan' }] } }),
  );
  assert.equal(noPlan.planMode, undefined);
  const noHook: any = await reportedHarness(
    { id: 'x', detected: true, signedIn: true },
    { ...deps(null), sessions: { modelsOf: () => [] } },
  );
  assert.equal(noHook.acp, undefined);
});

test('an agent’s own mode or mode setting moves the permission menu and the owner’s rules with it, on the session the chat runs now', async () => {
  const chatId = 'acp:fake:switched';
  const noted: string[] = [];
  const policy = createPolicy({
    audit: { governed: (e: any) => (noted.push(`${e.kind} ${e.what.mode}`), true), note: () => undefined },
  });
  const mode = { id: 'mode', category: 'mode', type: 'select', currentValue: 'a', options: [{ value: 'ro' }, { value: 'all' }] };
  const other = { id: 'approval', type: 'select', currentValue: 'a', options: [{ value: 'a' }] };
  const { host, calls } = fakeHost({ modes: MODES, configOptions: [mode, other, EFFORT] });
  host.quirksOf = () => ({ permissionModes: { ask: 'default', ro: 'read-only', plan: 'not-an-anchor' } });
  const lane: any[] = [];
  const controls = controlsOf({
    acpHost: host,
    isAcp: () => true,
    refOf: () => ({ kind: 'acp:fake', key: 'agent-session-2' }),
    publish: (_: string, patch: any) => lane.push(patch.permission),
    noteMode: policy.chatHooks.noteMode,
  });
  policy.checkRequest('chat.permit', { chatId, value: 'read-only' }, 'desktop');
  await controls.setMode({ chatId, modeId: 'ask' });
  assert.equal(policy.modeOf(chatId), 'default');
  assert.equal(calls.at(-1)[1], 'agent-session-2', 'a switched chat sets the agent session it runs now');
  await controls.setMode({ chatId, modeId: 'plan' });
  assert.equal(policy.modeOf(chatId), 'full-access', 'a mode with no anchor is held as the most trusting');
  await controls.setConfig({ chatId, configId: 'mode', value: 'ro' });
  assert.equal(policy.modeOf(chatId), 'read-only');
  await controls.setConfig({ chatId, configId: 'approval', value: 'a' });
  await controls.setConfig({ chatId, configId: 'effort', value: 'high' });
  assert.deepEqual(lane, ['default', null, 'read-only', null], 'a model or effort setting says nothing about the permission');
  // the audit names what was asked, and a ceiling lowered afterwards refuses the next send
  policy.checkRequest('chat.setMode', { chatId, modeId: 'plan' }, 'desktop');
  policy.checkRequest('chat.setConfigOption', { chatId, configId: 'mode', value: 'all' }, 'desktop');
  assert.deepEqual(noted.slice(-2), ['permission.set plan', 'permission.set mode=all']);
  policy.set({ ...policy.effective().doc, permissionMax: 'read-only' });
  assert.throws(() => policy.checkRequest('chat.send', { chatId }, 'desktop'), refusal('policy_refused'));
});

test('a ceiling lowered while the session reopens still keeps the agent’s own mode fixed', async () => {
  const { host, calls } = fakeHost();
  let max = 'full-access';
  const live = host.live;
  host.live = async () => {
    max = 'read-only';
    return live();
  };
  await assert.rejects(
    controlsOf({ acpHost: host, isAcp: () => true, ceiling: () => max }).setMode({ chatId: 'c', modeId: 'plan' }),
    refusal('policy_refused'),
  );
  assert.deepEqual(calls, []);
});

test('the lane carries "no permission" for a mode the menu cannot name; Plan is not offered for a plan that is only a setting', () => {
  assert.deepEqual(chatStateOf({ kind: 'state', chatId: 'c', patch: { permission: null } }), { chatId: 'c', patch: { permission: null } });
  const row = { id: 'opencode', detected: true, signedIn: true };
  const [setting] = agentsOf([{ ...row, acp: { configOptions: [{ id: 'mode', options: [{ value: 'plan' }] }] } }], 'mini');
  assert.equal(setting.planMode, undefined);
});

test('a chat that switched agents is re-checked on send by the agent it runs now, not by the shape of its id', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-acp-switched-'));
  const rules = createOwnerRules({ dataDir, report: () => undefined });
  const families = new Map([
    ['claude:now-acp', 'acp'],
    ['acp:opencode:now-claude', 'claude'],
  ]);
  const send = (chatId: string) => rules.policy.checkRequest('chat.send', { chatId }, 'desktop');
  try {
    const ids = [...families.keys(), 'acp:opencode:plain'];
    for (const chatId of ids) rules.policy.checkRequest('chat.permit', { chatId, value: 'full-access' }, 'desktop');
    rules.policy.set({ ...rules.policy.effective().doc, permissionMax: 'read-only' });
    // before the chats exist the id is all there is
    assert.doesNotThrow(() => send('claude:now-acp'));
    assert.throws(() => send('acp:opencode:plain'), refusal('policy_refused'));
    rules.attach({
      sessions: { drainChat: () => undefined, holdBy: () => undefined, chatRuntime: { familyOf: (id) => families.get(id) ?? 'acp' } },
    });
    assert.throws(() => send('claude:now-acp'), refusal('policy_refused'));
    // a Claude Code turn is clamped to the ceiling by its family, so the send goes on
    assert.doesNotThrow(() => send('acp:opencode:now-claude'));
  } finally {
    rules.managedFile.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a partial state keeps what the session said, one with nothing before it says only what it carries, and an agent with nothing says nothing', () => {
  const lane = createAcpLane();
  // nothing was ever advertised: nothing to clear
  assert.equal(lane.read({ kind: 'session', key: 'bare', state: {} }), null);
  // settings alone before any session: no modes are invented
  assert.equal(lane.read({ kind: 'state', key: 'late', state: { configOptions: [EFFORT] } })?.patch.acp?.modes, undefined);
  // a chat that had only settings and moves to an agent that declares nothing clears them
  assert.deepEqual(lane.read({ kind: 'session', key: 'late' }), { chatId: 'late', patch: { acp: null } });
  // a current mode alone, with no list ever said, is nothing to publish
  assert.equal(lane.read({ kind: 'state', key: 'early', state: { modes: { currentModeId: 'ask' } } }), null);
  // a list alone: no settings are invented
  assert.equal(lane.read({ kind: 'state', key: 'only', state: { modes: MODES } })?.patch.acp?.configOptions, undefined);
  const moved = lane.read({ kind: 'state', key: 'only', state: { modes: { currentModeId: 'plan', availableModes: [] } } });
  const modes = moved?.patch.acp?.modes as any;
  assert.equal(modes.currentModeId, 'plan');
  assert.equal(modes.availableModes.length, 2, 'an empty list keeps the one the agent said');
});

test('a refusal that is not an Error still has words, and a setting with no name is named by its id', async () => {
  const { host } = fakeHost({ modes: MODES, configOptions: [{ id: 'bare', type: 'select', options: [{ value: 'a' }] }] });
  const controls = controlsOf({ acpHost: host, isAcp: () => true });
  await assert.rejects(controls.setConfig({ chatId: 'c', configId: 'bare', value: 'z' }), (e: any) =>
    /does not offer z for bare/.test(e.message),
  );
  host.setMode = async () => {
    throw new Error('the agent says no');
  };
  await assert.rejects(controls.setMode({ chatId: 'c', modeId: 'plan' }), (e: any) => /the agent says no/.test(e.message));
  host.setMode = async () => {
    throw 'broken';
  };
  await assert.rejects(
    controls.setMode({ chatId: 'c', modeId: 'plan' }),
    (e: any) => e.code === 'mode_unavailable' && /could not change that/.test(e.message),
  );
});

test('the chats read the ceiling the policy holds now', () => {
  const policy = createPolicy({});
  policy.set({ ...policy.effective().doc, permissionMax: 'read-only' });
  assert.equal(policy.chatHooks.ceiling(), 'read-only');
});
