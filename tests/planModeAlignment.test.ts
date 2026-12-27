// Plan mode alignment across Claude Code, Codex and local ACP harnesses:
// same-mode steering, stale plan stripping on exit, Claude basePermission/restoreMode, Codex and config-option ACP read-only anchors, and ACP plan toggling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, tick, codex } from './support/controller/fixture.ts';
const claude = (key: string, msg: any) => ({ key, kind: 'message', msg });
import { acpSessionState } from '../shared/acpSessionState.mjs';
import { acpInPlanMode, acpPlanExit } from '../shared/acpMode.mjs';

const require = createRequire(import.meta.url);
const { claudeTurnSettings } = require('../electron/harness/claude/turnSettings.cjs');
const { notePermission } = require('../electron/harness/claude/fullAccessAsks.cjs');
const { planPermissionReply } = require('../electron/harness/claude/permissionReplies.cjs');
const { anchorOf } = require('../electron/capabilities/contract/policy.cjs');
const { sendPrompt } = require('../electron/harness/acp/prompt.cjs');
const { applySettings } = require('../electron/harness/acp/settings.cjs');
const { AcpTurns } = require('../electron/harness/acpTurns.cjs');
const { CodexAdapter } = require('../electron/harness/codex.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const Q = require('../electron/harness/quirks/index.cjs');

test('ChatController: same-mode plan follow-ups steer while cross-mode follow-ups queue', async () => {
  for (const chat of ['t1', 'claude:p1']) {
    const { c, execs, s } = setup();
    // Start a plan turn
    assert.equal(c.send(chat, { text: 'draft plan', opts: { plan: true, human: true } }, 1).action, 'started');
    await tick();
    // Follow-up in plan mode with followUp: 'steer' steers into the running plan turn
    const steered = c.send(chat, { text: 'also cover oauth', followUp: 'steer', opts: { plan: true, human: true } }, 1);
    assert.equal(steered.action, 'steered', `${chat}: plan follow-up steers into running plan turn`);
    assert.equal(execs.at(-1)?.kind, chat === 't1' ? 'steer' : 'claude-steer');
    // Follow-up with plan toggled OFF must queue instead of steering into a running plan turn
    const queued = c.send(chat, { text: 'implement now', followUp: 'steer', opts: { plan: false, human: true } }, 1);
    assert.equal(queued.action, 'queued', `${chat}: non-plan follow-up queues while plan turn runs`);
    assert.equal(s(chat).queue.length, 1);
    // sendNow on a mismatched-mode queued item keeps it at front of queue rather than steering into wrong mode
    const res = c.sendNow(chat, queued.id, 1, true);
    assert.deepEqual(res, { status: 'queued' }, `${chat}: sendNow does not steer non-plan into plan turn`);
    assert.equal(s(chat).queue[0]?.id, queued.id);
    // After the plan turn ends, the queued non-plan turn drains and starts in non-plan mode
    if (chat === 't1') c.onCodexMessage(codex('turn/completed', { threadId: chat, turn: { id: 'turn-1', status: 'completed' } }));
    else c.onClaudeEvent(claude(chat, { type: 'result', subtype: 'success', result: 'planned' }));
    await tick();
    // Now a non-plan turn is running: plan: true follow-up must queue, plan: false steers
    assert.equal(c.send(chat, { text: 'plan again', followUp: 'steer', opts: { plan: true, human: true } }, 1).action, 'queued');
    assert.equal(c.send(chat, { text: 'keep going', followUp: 'steer', opts: { plan: false, human: true } }, 1).action, 'steered');
  }
});

test('ChatController: leaving plan mode mid-turn strips stale opts.plan from queued follow-ups', async () => {
  const { c, execs, s } = setup();
  const chat = 'claude:exit';
  c.send(chat, { text: 'plan it', opts: { plan: true, human: true } }, 1);
  await tick();
  // User queues a follow-up while Claude is still planning (in Queue mode)
  c.send(chat, { text: 'add tests too', followUp: 'queue', opts: { plan: true, human: true } }, 1);
  assert.equal(s(chat).queue.length, 1);
  assert.equal(s(chat).queue[0].opts.plan, true);
  // User approves ExitPlanMode; Claude reports permissionMode leaving 'plan'
  c.onClaudeEvent(claude(chat, { type: 'system', subtype: 'status', permissionMode: 'default' }));
  assert.equal(s(chat).plan, false);
  assert.equal(s(chat).queue[0].opts.plan, false, 'stale plan flag cleared from queued item');
  // A new message explicitly queued in plan mode AFTER leaving plan keeps opts.plan: true
  c.send(chat, { text: 'next plan', followUp: 'queue', opts: { plan: true, human: true } }, 1);
  assert.equal(s(chat).queue[1].opts.plan, true);
  // Turn ends: first queued item starts with plan: false (does not re-enter plan mode)
  c.onClaudeEvent(claude(chat, { type: 'result', subtype: 'success', result: 'done' }));
  await tick();
  assert.equal(execs.at(-1)?.item.text, 'add tests too');
  assert.equal(execs.at(-1)?.item.opts.plan, false);
});

test('Claude turnSettings normalizes basePermission for models without autoMode support', () => {
  const adapter = {
    prefs: () => ({ permission: 'auto-review' }),
    accountOf: () => 'a',
    savedSettings: () => ({ permission: 'auto-review' }),
    own: new Map(),
    pinnedModel: () => null,
    pinnedEffort: () => null,
    probeInfo: () => ({
      models: [
        { value: 'claude-no-auto', supportsAutoMode: false },
        { value: 'claude-auto', supportsAutoMode: true },
      ],
    }),
  };
  assert.equal(claudeTurnSettings(adapter, 'c1', { plan: true, model: 'claude-no-auto' }).basePermission, 'default');
  assert.equal(claudeTurnSettings(adapter, 'c1', { plan: true, model: 'claude-auto' }).basePermission, 'auto-review');
});

test('Claude notePermission updates restoreMode while in plan mode so ExitPlanMode restores the updated permission', () => {
  const s: any = { key: 'claude:p', permission: 'plan', nativeMode: 'plan', restoreMode: 'bypassPermissions', sent: 1 };
  // User changes permission to default while in plan mode
  notePermission(s, 'default');
  assert.equal(s.permission, 'default');
  assert.equal(s.restoreMode, 'default');
  // User changes permission again to auto-review while still in plan mode (nativeMode is still 'plan')
  notePermission(s, 'auto-review');
  assert.equal(s.restoreMode, 'auto');
  let reply: any;
  const resolve = planPermissionReply({
    state: { emit: () => undefined },
    lifetime: { active: () => true },
    s,
    toolName: 'ExitPlanMode',
    options: {},
    requestId: 'r1',
    finish: (r: any) => void (reply = r),
  });
  resolve({ behavior: 'allow', updatedInput: {} });
  assert.deepEqual(reply.updatedPermissions, [{ type: 'setMode', mode: 'auto', destination: 'session' }]);

  // Outside plan mode, noting a non-read-only escalation does not pre-set restoreMode before CLI accepts
  const normal: any = { key: 'claude:n', permission: 'default', nativeMode: 'default', restoreMode: 'default', sent: 1 };
  notePermission(normal, 'full-access');
  assert.equal(normal.permission, 'full-access');
  assert.equal(normal.restoreMode, 'default');
  // Moving to read-only (which skips CLI setPermissionMode) does update restoreMode to dontAsk
  notePermission(normal, 'read-only');
  assert.equal(normal.restoreMode, 'dontAsk');
});

test('Codex plan turns patch SessionState permission to plan for read-only capability anchor', async () => {
  const state = new SessionStore();
  const requests: any[] = [];
  const adapter = new CodexAdapter({
    server: { listeners: new Set() },
    send: () => undefined,
    state,
    prefs: () => ({ permission: 'full-access' }),
  });
  adapter.ensureResumed = async () => undefined;
  adapter.touch = () => undefined;
  adapter.nativeLifecycle = { turnEnded: async () => undefined };
  adapter.defaults = async () => ({ defaultModel: 'gpt-5', model: 'gpt-5', efforts: {}, inputs: {} });
  adapter.request = async (method: string, params: any) => {
    requests.push([method, params]);
    return { turn: { id: 't-plan' } };
  };
  adapter.meta.set('thread-1', { cwd: '/repo', preview: 'hi' });
  const ref = { kind: 'codex', id: 'thread-1', key: 'thread-1' };
  await adapter.startTurn('thread-1', ref, { id: 'i1', text: 'plan it', opts: { plan: true, human: true } });
  assert.equal(state.get('thread-1').permission, 'plan');
  assert.equal(anchorOf({ harness: 'codex', permission: state.get('thread-1').permission }), 'readOnly');
  await adapter.startTurn('thread-1', ref, { id: 'i2', text: 'implement it', opts: { plan: false, human: true } });
  assert.equal(state.get('thread-1').permission, 'full-access');
  assert.equal(anchorOf({ harness: 'codex', permission: state.get('thread-1').permission }), 'full');
});

test('ACP plan mode: AcpTurns + sendPrompt enter/leave plan mode via quirks, preserve new-chat ModePicker default, and anchor codex-acp read-only', async () => {
  // 1. codex-acp read-only anchor and acpPlanExit via collaboration_mode config option
  const codexAcpQuirks = Q.quirks('codex-acp');
  const codexAcpState = acpSessionState({
    key: 'acp:codex-acp:1',
    modes: { currentModeId: 'workspace-write', availableModes: [{ id: 'workspace-write' }, { id: 'read-only' }] },
    configOptions: [
      {
        id: 'collaboration_mode',
        category: 'other',
        type: 'select',
        currentValue: 'plan',
        options: [
          { value: 'default', name: 'Default' },
          { value: 'plan', name: 'Plan' },
        ],
      },
    ],
    anchors: codexAcpQuirks.anchors,
    plan: codexAcpQuirks.plan,
  });
  assert.equal(anchorOf({ harness: 'acp:codex-acp', acp: codexAcpState }), 'readOnly');
  assert.equal(acpInPlanMode(codexAcpState), true);
  assert.deepEqual(acpPlanExit(codexAcpState), { via: 'config', configId: 'collaboration_mode', modeId: 'default' });

  // 2. AcpTurns forwards opts.plan into acpSend payload
  const forwarded: any[] = [];
  const acpTurns = new AcpTurns({
    send: async (_chatId: string, _key: string, payload: any) => (forwarded.push(payload), { turnId: 'at-1' }),
    rename: () => undefined,
    readImage: async () => null,
  });
  await acpTurns.startTurn(
    'acp:opencode:1',
    { kind: 'acp:opencode', id: '1', key: 'acp:opencode:1' },
    { id: 'm1', text: 'plan', opts: { plan: true } },
  );
  assert.equal(forwarded[0].plan, true);

  // 3. sendPrompt enters plan on p.plan: true and restores prior mode + afterPlan note on p.plan: false
  const ocQuirks = Q.quirks('opencode');
  const sent: any[] = [];
  const modeCalls: any[] = [];
  const makeOpt = (cur: string) => [
    {
      id: 'mode',
      category: 'mode',
      type: 'select',
      currentValue: cur,
      options: [{ value: 'mopilot-ask' }, { value: 'plan' }, { value: 'build' }],
    },
  ];
  const chat: any = {
    key: 'acp:opencode:1',
    harness: 'opencode',
    sessionId: 's1',
    state: { configOptions: makeOpt('mopilot-ask') },
    agent: { caps: {}, request: (m: string, p: any) => (sent.push([m, p]), new Promise(() => {})) },
  };
  const host: any = {
    label: () => 'opencode',
    starting: new Map(),
    ensure: async () => chat,
    quirksOf: () => ocQuirks,
    items: { append: () => {}, readAsync: async () => [] },
    emitEvent: () => {},
    now: () => 0,
    audioDispatch: {},
    assertChatCurrent: () => {},
    setConfigOption: async (_key: string, id: string, value: string) => {
      modeCalls.push([id, value]);
      chat.state.configOptions = makeOpt(value);
    },
  };
  await sendPrompt(host, chat.key, { blocks: [{ type: 'text', text: 'plan it' }], plan: true });
  assert.deepEqual(modeCalls, [['mode', 'plan']]);
  assert.equal(chat.promptMode, 'plan');
  chat.prompting = null;
  await sendPrompt(host, chat.key, { blocks: [{ type: 'text', text: 'build it' }], plan: false });
  assert.deepEqual(modeCalls, [
    ['mode', 'plan'],
    ['mode', 'mopilot-ask'],
  ]);
  assert.equal(sent[1][1].prompt[0].text, ocQuirks.afterPlan, 'afterPlan reminder sent after leaving plan');

  // 4. New chat opened with ModePicker default 'plan' is not undone by initial p.plan: false
  const freshChat: any = {
    key: 'acp:opencode:2',
    harness: 'opencode',
    sessionId: 's2',
    state: { configOptions: makeOpt('mopilot-ask') },
    agent: {
      caps: {},
      request: async (m: string, p: any) => {
        if (m === 'session/set_config_option') return { configOptions: makeOpt(p.value) };
        return new Promise(() => {});
      },
    },
  };
  const freshCalls: any[] = [];
  const freshHost: any = {
    ...host,
    ensure: async () => freshChat,
    setConfigOption: async (_key: string, id: string, value: string) => {
      freshCalls.push([id, value]);
      freshChat.state.configOptions = makeOpt(value);
    },
  };
  await applySettings(freshHost, freshChat, { mode: 'plan' });
  await sendPrompt(freshHost, freshChat.key, { blocks: [{ type: 'text', text: 'first prompt' }], plan: false });
  assert.deepEqual(freshCalls, [], 'initial ModePicker plan default preserved on first prompt');
  freshChat.prompting = null;
  await sendPrompt(freshHost, freshChat.key, { blocks: [{ type: 'text', text: 'leave plan' }], plan: false });
  assert.deepEqual(freshCalls, [['mode', 'mopilot-ask']], 'subsequent plan: false exits plan mode');
});

/** A host with one open opencode chat in its `mode` config option, recording what is set and said. */
function optionHost(mode: string) {
  const said: any[] = [];
  const chat: any = {
    key: 'k',
    harness: 'opencode',
    planBefore: null,
    state: {
      configOptions: [{ id: 'mode', type: 'select', currentValue: mode, options: ['build', 'plan'].map((value) => ({ value })) }],
    },
  };
  const host: any = {
    chats: new Map([['k', chat]]),
    quirksOf: () => ({ plan: { configOption: 'mode', value: 'plan' } }),
    assertChatCurrent() {},
    emitEvent: (e: any) => said.push(e.state.planPicked),
    setConfigOption: async (_key: string, _id: string, value: string) => void (chat.state.configOptions[0].currentValue = value),
    setMode: async () => undefined,
  };
  return { host, chat, said };
}

test('a pick is said from one place; picking the plan mode forgets the mode Plan would have gone back to', async () => {
  const { pickSetting } = require('../electron/harness/acp/planMode.cjs');
  const { host, chat, said } = optionHost('build');
  chat.planBefore = { via: 'config', configId: 'mode', value: 'build' };
  await pickSetting(host, 'k', { configId: 'model', value: 'p/two' });
  assert.ok(chat.planBefore, 'a model pick says nothing about Plan');
  await pickSetting(host, 'k', { configId: 'mode', value: 'plan' });
  assert.equal(chat.planBefore, null);
  await pickSetting(host, 'k', { modeId: 'ask' });
  assert.deepEqual(said, ['model', 'mode', 'ask']);
});

test("Plan switched off leaves the agent's plan mode at once between turns, else when the turn ends", async () => {
  const { planSwitched, leaveDuePlan, applyPlanMode } = require('../electron/harness/acp/planMode.cjs');
  const { host, chat } = optionHost('plan');
  const mode = () => chat.state.configOptions[0].currentValue;
  const planned = () => {
    chat.state.configOptions[0].currentValue = 'plan';
    chat.planBefore = { via: 'config', configId: 'mode', value: 'build' };
  };
  planned();
  chat.openedInPlan = true;
  await planSwitched(host, 'k', false);
  assert.equal(mode(), 'build');
  planned();
  chat.prompting = {};
  await planSwitched(host, 'k', false);
  assert.equal(mode(), 'plan', 'a running turn keeps its mode');
  chat.prompting = null;
  leaveDuePlan(host, chat);
  await applyPlanMode(host, chat, false);
  assert.equal(mode(), 'build');
  assert.equal(chat.planLeaving, null);
  // back on before the turn ended: nothing is left to leave
  planned();
  chat.prompting = {};
  await planSwitched(host, 'k', false);
  await planSwitched(host, 'k', true);
  chat.prompting = null;
  leaveDuePlan(host, chat);
  assert.equal(mode(), 'plan');
  // a mode that can't be set is noted, not thrown into the turn's end
  chat.prompting = {};
  await planSwitched(host, 'k', false);
  chat.prompting = null;
  host.setConfigOption = async () => Promise.reject(new Error('gone'));
  leaveDuePlan(host, chat);
  await chat.planLeaving;
  await planSwitched(host, 'gone', false);
  await planSwitched(undefined, 'k', false);
});

test('the plan mode picked during a turn outlives a Plan switched off before it: the next message still only plans', async () => {
  const { planSwitched, leaveDuePlan, pickSetting } = require('../electron/harness/acp/planMode.cjs');
  const { host, chat } = optionHost('plan');
  chat.planBefore = { via: 'config', configId: 'mode', value: 'build' };
  chat.prompting = {};
  await planSwitched(host, 'k', false);
  await pickSetting(host, 'k', { configId: 'mode', value: 'plan' });
  chat.prompting = null;
  leaveDuePlan(host, chat);
  await chat.planLeaving;
  assert.equal(chat.state.configOptions[0].currentValue, 'plan');
  // another setting picked in that turn says nothing about Plan: the turn's end leaves it as asked
  chat.prompting = {};
  await planSwitched(host, 'k', false);
  await pickSetting(host, 'k', { modeId: 'fast' });
  chat.prompting = null;
  leaveDuePlan(host, chat);
  await chat.planLeaving;
  assert.equal(chat.state.configOptions[0].currentValue, 'build');
});

test("session:patch turning Plan off takes an ACP chat's agent out of its plan mode", async () => {
  const { register } = require('../electron/app/ipc/sessions.cjs');
  const handlers = new Map<string, any>();
  const { host, chat } = optionHost('plan');
  chat.planBefore = { via: 'config', configId: 'mode', value: 'build' };
  register(
    { handle: (name: string, handler: any) => handlers.set(name, handler), on() {} },
    {
      execWindows: new Set(),
      viewedBy: new Map(),
      chromeHandoffRoute: () => 'extension',
      live: {
        controller: { ref: () => ({ key: 'k' }) },
        sessions: { clientPatch: () => ({}) },
        chats: { records: new Map() },
        acpHost: host,
        peerRuntime: { registerIpc() {} },
      },
    },
  );
  handlers.get('session:patch')({}, 'chat', { plan: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(chat.state.configOptions[0].currentValue, 'build');
});
