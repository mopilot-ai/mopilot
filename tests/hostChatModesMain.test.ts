// Main's side of a machine chat's own agent modes (feature `acpModes`): the lane's `permission: null` and `state.acp`, the pick that must not go out over the agent's mode, Plan that is only a setting, and the request itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chatAcpOf, configPlanOf, planExitOf } from '../shared/host/chatAcpView.mjs';

const require = createRequire(import.meta.url);
const { createChatState } = require('../electron/host/remoteChatState.cjs');
const { remotePicks, hostPickOf } = require('../electron/host/remotePicks.cjs');
const { laneOf, keepAgent } = require('../electron/host/wiring.cjs');
const { setChatMode } = require('../electron/host/remoteChatModes.cjs');
const { registerHostChatActions } = require('../electron/app/ipc/hostChatActions.cjs');

const CHAT = 'acp:opencode:3f2b6f58-4a1e-4e0b-9b7c-1d2e3f4a5b6c';
const setting = (current: string) => ({
  configOptions: [
    {
      id: 'mode',
      category: 'mode',
      type: 'select',
      currentValue: current,
      options: ['build', 'plan', 'mopilot-ask'].map((value) => ({ value, name: value })),
    },
  ],
});

test('the lane’s modes are taken only in the shape the app draws', () => {
  for (const bad of [null, 'x', [], {}, { modes: { availableModes: [null, {}] } }, { configOptions: [7] }])
    assert.equal(chatAcpOf(bad), null);
  assert.deepEqual(chatAcpOf({ modes: { currentModeId: 4, availableModes: [{ id: 'a' }, null] } }), {
    modes: { currentModeId: null, availableModes: [{ id: 'a' }] },
    configOptions: null,
  });
  assert.deepEqual(chatAcpOf({ modes: { currentModeId: 'a', availableModes: [{ id: 'a' }] }, configOptions: [{ id: 'm' }] }), {
    modes: { currentModeId: 'a', availableModes: [{ id: 'a' }] },
    configOptions: [{ id: 'm' }],
  });
  assert.deepEqual(chatAcpOf({ configOptions: [{ id: 'm' }] }), { modes: null, configOptions: [{ id: 'm' }] });
});

test('a plan that is a value of the mode setting is found, and left for the mode before it or the one that asks; never guessed', () => {
  assert.deepEqual(configPlanOf(setting('plan')), { configId: 'mode', on: true });
  assert.deepEqual(configPlanOf(setting('build')), { configId: 'mode', on: false });
  assert.equal(configPlanOf(null), null);
  assert.equal(configPlanOf({ modes: { currentModeId: 'plan', availableModes: [{ id: 'plan' }] } }), null, 'a mode of the agent’s own');
  assert.equal(configPlanOf({ configOptions: [{ id: 'mode', category: 'mode', type: 'select', options: [{ value: 'a' }] }] }), null);
  const quirks = { 'mopilot-ask': 'default', build: 'full-access' };
  assert.equal(planExitOf(setting('plan'), quirks, 'build'), 'build');
  assert.equal(planExitOf(setting('plan'), quirks, 'plan'), 'mopilot-ask');
  assert.equal(planExitOf(setting('plan'), quirks, 'gone'), 'mopilot-ask');
  assert.equal(planExitOf(setting('plan'), null, undefined), null);
  assert.equal(planExitOf(null, quirks, 'build'), null);
});

test('the state lane shows `permission: null` as no anchor, tells it to the chat, and keeps the agent’s modes', async () => {
  const patched: any[] = [];
  const own: any[] = [];
  const store = { has: () => true, get: () => ({}), patch: (_: string, p: any) => patched.push(p) };
  const lane = createChatState({
    items: {},
    emit: () => undefined,
    state: () => store,
    questions: () => null,
    now: () => 1,
    ownMode: (id: string, value: string | null) => own.push([id, value]),
  });
  const f = { chatId: CHAT, hostId: 'box', gone: false };
  await lane.apply(f, { permission: null, acp: setting('build') });
  assert.deepEqual(patched.pop(), { permission: null, hostAcp: { modes: null, configOptions: setting('build').configOptions } });
  await lane.apply(f, { permission: 'read-only', acp: null });
  assert.deepEqual(patched.pop(), { permission: 'read-only', hostAcp: null });
  await lane.apply(f, { permission: 'nonsense' });
  assert.equal(patched.length, 0);
  await lane.apply({ ...f, gone: true }, { permission: null });
  // a lane replayed after a switch to Claude Code still holds the agent before's null: it says nothing of the new one
  patched.length = 0;
  await lane.apply(f, { harness: 'claude', permission: null });
  assert.equal(patched.length, 0);
  assert.deepEqual(own, [
    [CHAT, 'box'],
    [CHAT, null],
  ]);
  // a lane with no keeper for it still shows it
  const bare = createChatState({ items: {}, emit: () => undefined, state: () => store, questions: () => null, now: () => 1 });
  await bare.apply(f, { permission: null });
  assert.deepEqual(patched.pop(), { permission: null });
  await bare.apply(f, { attention: null });
  assert.doesNotThrow(() => bare.switched(f, { turnId: 't1', text: 'Moved to Codex' }), 'a lane with no keeper for notes drops them');
});

test('following a chat anew drops the agent’s modes the old subscription said', () => {
  const patched: any[] = [];
  let held: any = { hostAcp: setting('build') };
  const store = { has: () => true, get: () => held, patch: (_: string, p: any) => patched.push(p) };
  const lane = createChatState({ items: {}, emit: () => undefined, state: () => store, questions: () => null, now: () => 1 });
  lane.withdrawSuggestion(CHAT);
  assert.deepEqual(patched, [{ hostAcp: null }]);
  held = {};
  lane.withdrawSuggestion(CHAT);
  assert.equal(patched.length, 1);
});

function kept(start: Record<string, any> = {}) {
  let config: Record<string, any> = { ...start };
  const told: any[] = [];
  let writes = true;
  const chats = {
    record: () => ({ meta: { config } }),
    get: () => ({ meta: { config } }),
    patchMeta: (_: string, patch: any) => (writes ? ((config = patch.config), true) : false),
  };
  const deps = {
    live: { chats, controller: { ref: () => ({ kind: 'acp:opencode' }) } },
    broadcastAll: (...a: any[]) => void told.push(a[0]),
  };
  return { deps, told, config: () => config, refuse: () => (writes = false) };
}

test('entering the agent’s own mode drops the earlier pick once; a lane that says it again keeps a pick made since', () => {
  const pick = { hostId: 'box', harness: 'opencode', value: 'full-access' };
  const k = kept({ hostPermission: pick });
  const lane = laneOf({ handle: () => undefined }, () => true, k.deps);
  lane.ownMode(CHAT, null);
  assert.deepEqual(k.told, [], 'an anchor on a chat that was never in an own mode changes nothing');
  lane.ownMode(CHAT, 'box');
  assert.deepEqual(k.config(), { hostPermission: null, hostOwnMode: 'box' });
  assert.deepEqual(hostPickOf(k.deps.live, CHAT), { ownMode: 'box' });
  k.config().hostPermission = pick;
  lane.ownMode(CHAT, 'box');
  assert.deepEqual(hostPickOf(k.deps.live, CHAT), { ...pick, ownMode: 'box' });
  lane.ownMode(CHAT, null);
  assert.deepEqual(k.config(), { hostPermission: pick, hostOwnMode: null });
  assert.deepEqual(k.told, ['chats:changed', 'chats:changed']);
  k.refuse();
  lane.ownMode(CHAT, 'box');
  assert.equal(k.told.length, 2, 'a chat that cannot be saved tells no one');
  assert.doesNotThrow(() => laneOf({ handle: () => undefined }, () => true, { live: {} }).ownMode(CHAT, 'box'));
  assert.equal(hostPickOf(undefined, CHAT), undefined);
});

test('a switch to Claude Code or Codex forgets the own mode; another basic agent’s lane decides for itself', () => {
  const same = kept({ hostOwnMode: 'box' });
  keepAgent(same.deps, CHAT, 'acp:kimi');
  assert.equal(same.config().hostOwnMode, 'box');
  const other = kept({ hostOwnMode: 'box' });
  keepAgent(other.deps, CHAT, 'claude');
  assert.equal(other.config().hostOwnMode, null);
});

const base = {
  chatId: CHAT,
  hostId: 'box',
  opts: {},
  kind: 'acp:opencode',
  permissionsOf: () => ['default', 'read-only', 'full-access'],
  userDefault: 'full-access',
};

test('in the agent’s own mode a message carries no default and no earlier word, only a pick made since', () => {
  assert.deepEqual(
    remotePicks({ ...base, permission: { ownMode: 'box' } }),
    {},
    'a starting chat does not fall back to this Mac’s default',
  );
  assert.deepEqual(remotePicks({ ...base, permission: { ownMode: 'box' }, chat: { permission: 'read-only' } }), {});
  assert.deepEqual(
    remotePicks({
      ...base,
      permission: { ownMode: 'box' },
      opts: { hostPermission: { hostId: 'box', harness: 'opencode', value: 'default' } },
    }),
    { hostMode: 'default' },
  );
});

test('an own mode kept for another machine, or on Claude Code, holds nothing back; a pick for another agent does not lift it', () => {
  assert.deepEqual(remotePicks({ ...base, permission: { ownMode: 'elsewhere' } }), { hostMode: 'full-access' });
  assert.deepEqual(
    remotePicks({ chatId: 'acp:host-claude:c', hostId: 'box', opts: {}, permission: { ownMode: 'box' }, userDefault: 'default' }),
    { hostMode: 'default' },
  );
  assert.deepEqual(remotePicks({ ...base, permission: { hostId: 'box', harness: 'claude', value: 'read-only', ownMode: 'box' } }), {});
});

test('Plan entered from the agent’s own mode goes in over “ask before acting”, which turning it off goes back to', () => {
  const planOk = () => true;
  assert.deepEqual(remotePicks({ ...base, planOk, opts: { plan: true }, permission: { ownMode: 'box' } }), {
    hostMode: 'plan',
    hostBase: 'default',
  });
  assert.deepEqual(
    remotePicks({ ...base, planOk, opts: { plan: true }, permission: { ownMode: 'box' }, permissionsOf: () => ['read-only'] }),
    {
      hostMode: 'plan',
    },
  );
});

test('a Plan that is on as a setting goes with no Plan and no mode that would leave it', () => {
  const chat = { permission: 'read-only', hostAcp: setting('plan') };
  assert.deepEqual(remotePicks({ ...base, opts: { plan: true }, chat }), {});
  assert.deepEqual(
    remotePicks({ ...base, opts: { plan: true }, chat, permission: { hostId: 'box', harness: 'opencode', value: 'full-access' } }),
    {},
    'a pick kept from before never takes a Plan message out of Plan',
  );
  // no longer on there: the message keeps Plan, and the send refuses it with its words
  assert.deepEqual(remotePicks({ ...base, opts: { plan: true }, chat: { hostAcp: setting('build') }, starting: false }), { plan: true });
});

function mac(call: (...a: any[]) => any, config: Record<string, any> = {}) {
  return {
    hostOwnership: { get: () => ({ hostId: 'box', epoch: 3 }) },
    connectedHostFor: () => ({ call }),
    chats: { get: () => ({ meta: { config } }) },
  };
}
const row = () => ({ name: 'Box' });

test('a mode or setting reaches the chat’s machine with its epoch and a key', async () => {
  const sent: any[] = [];
  const live = mac(async (...a: any[]) => void sent.push(a));
  assert.deepEqual(await setChatMode(live, row, CHAT, { modeId: 'plan' }, () => 'k1'), { ok: true });
  assert.deepEqual(await setChatMode(live, row, CHAT, { configId: 'mode', value: null }, () => 'k2'), { ok: true });
  assert.deepEqual(sent, [
    ['chat.setMode', { chatId: CHAT, epoch: 3, key: 'k1', modeId: 'plan' }],
    ['chat.setConfigOption', { chatId: CHAT, epoch: 3, key: 'k2', configId: 'mode', value: null }],
  ]);
  assert.deepEqual(await setChatMode(live, row, CHAT, { modeId: 'plan' }), { ok: true });
  assert.match((sent[2] as any)[1].key, /^[0-9a-f-]{36}$/);
});

test('a chat of this Mac is invalid; a machine out of reach and each refusal come back as one line', async () => {
  for (const live of [undefined, { hostOwnership: { get: () => ({ hostId: 'local' }) } }])
    await assert.rejects(setChatMode(live, row, CHAT, { modeId: 'a' }), /runs on this Mac/);
  const away = { ok: false, line: "Can't reach Box, so the mode is unchanged." };
  assert.deepEqual(await setChatMode({ ...mac(async () => 0), connectedHostFor: () => null }, row, CHAT, { modeId: 'a' }), away);
  const failing = (error: object, config?: Record<string, any>) =>
    mac(async () => {
      throw Object.assign(new Error('it said no'), error);
    }, config);
  assert.deepEqual(await setChatMode(failing({ code: 'host_unreachable' }), row, CHAT, { modeId: 'a' }), away);
  const refused: any = await setChatMode(failing({ code: 'mode_unavailable' }), row, CHAT, { modeId: 'a' });
  assert.match(refused.line, /OpenCode on Box can't change to that mode: it said no/i);
  const ruled: any = await setChatMode(
    failing({ code: 'policy_refused', details: { key: 'permissionMax', max: 'read-only' } }, { hostAgent: 'acp:kimi' }),
    row,
    CHAT,
    { modeId: 'a' },
  );
  assert.equal(ruled.mode, 'read-only');
  assert.match(ruled.line, /Box/);
  const unknown: any = await setChatMode(failing({ code: 'brand_new' }), () => null, 'plain', undefined);
  assert.deepEqual(unknown, { ok: false, line: 'it said no' });
  const silent: any = await setChatMode(
    mac(async () => {
      throw {};
    }),
    () => null,
    CHAT,
    { modeId: 'a' },
  );
  assert.equal(silent.line, 'The machine could not change that.');
});

test('the chat actions on a machine are registered through the Host gate', async () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  const asked: any[] = [];
  const live = {
    remoteSend: () => ({
      switchTo: (...a: any[]) => (asked.push(['switch', ...a]), 'S'),
      goal: (...a: any[]) => (asked.push(['goal', ...a]), 'G'),
    }),
    hostOwnership: { get: () => ({ hostId: 'box', epoch: 1 }) },
    connectedHostFor: () => null,
  };
  registerHostChatActions({ handle: (c: string, f: any) => handlers.set(c, f), deps: { live }, service: () => ({ row }) });
  assert.equal(handlers.get('host:chatSwitch')!('c', { harness: 'codex' }), 'S');
  assert.equal(handlers.get('host:chatGoal')!('c', { action: 'clear' }), 'G');
  assert.deepEqual(await handlers.get('host:chatMode')!(CHAT, { modeId: 'a' }), {
    ok: false,
    line: "Can't reach Box, so the mode is unchanged.",
  });
  await assert.rejects(
    handlers.get('host:chatMode')!(undefined, { modeId: 'a' }).then(() => Promise.reject(new Error('runs on this Mac'))),
  );
  assert.equal(asked.length, 2);
});
