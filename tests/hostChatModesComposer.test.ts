// The composer's side of a machine chat's own agent modes: the Mode group beside the permission rows, the agent's own mode on the trigger, Plan that is only a setting, and a refusal said in one line with its one action.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

let state: any = {};
let session: any = {};
let answer: any = { ok: true };
const toasts: any[] = [];
const changes: any[] = [];
const asked: any[] = [];
const sessions: any[] = [];
mockSource('src/store/core.ts', {
  useStore: (f: any) => f(state),
  get: () => state,
  toast: (...a: any[]) => toasts.push(a),
  set: (p: any) => Object.assign(state, typeof p === 'function' ? p(state) : p),
});
mockSource('src/store/projects.ts', {
  setChatConfig: (id: string, p: any) => {
    changes.push([id, p]);
    state.chatConfig[id] = { ...state.chatConfig[id], ...p };
  },
});
installNativeStub({
  host: {
    chatMode: async (...a: unknown[]) => {
      asked.push(a);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  },
});
mockSource('src/session/open.ts', { openLink: () => {} });
mockSource('src/store/session/useSession.ts', {
  useSessionField: (_: any, f: any) => f(session),
  setSession: (...a: any[]) => sessions.push(a),
});
let machines: any[] = [];
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines, resolved: true }) });
mockSource('src/session/useComposerLocation.ts', { useComposerLocation: () => ({ machine: 'Box', machineId: 'box', pending: false }) });
mockSource('src/session/useHostAgentChoice.ts', { useHostAgentChoice: () => null });
mockSource('src/components/composer/ComposerCommands.ts', { blocked: () => false });
mockSource('src/store/hostAgent.ts', { hostAgentOf: () => 'opencode' });

const { createElement: h } = await import('react');
const { HostAcpPermissionPicker } = await import('../src/components/composer/HostAcpPermissionPicker.tsx');
const { useComposerPlan } = await import('../src/components/composer/useComposerPlan.ts');
const { chooseHostMode, NO_PLAN_EXIT } = await import('../src/session/hostChatMode.ts');

const where = { hostId: 'box', agent: 'opencode', permissions: ['default', 'read-only'] };
const values = ['build', 'plan', 'mopilot-ask'];
const setting = (current: string) => ({
  modes: null,
  configOptions: [
    { id: 'mode', category: 'mode', type: 'select', currentValue: current, options: values.map((value) => ({ value, name: value })) },
  ],
});
const modes = (current: string | null) => ({
  modes: {
    currentModeId: current,
    availableModes: [
      { id: 'build', name: 'build', description: 'Edits' },
      { id: 'mopilot-ask', name: 'ask' },
    ],
  },
  configOptions: null,
});
function reset() {
  state = {
    chatConfig: {},
    prefs: { permission: 'default' },
    basicHarnesses: [{ id: 'opencode', permissionModes: { 'mopilot-ask': 'default', plan: 'read-only' }, agentModes: ['build'] }],
  };
  session = { permission: null, hostAcp: null };
  answer = { ok: true };
  machines = [{ id: 'box', agents: [{ id: 'opencode', permissions: ['default', 'read-only'] }] }];
  toasts.length = changes.length = asked.length = sessions.length = 0;
}
const picker = (over: object = {}) =>
  h(HostAcpPermissionPicker, {
    threadId: 'c',
    hostId: 'box',
    agent: 'opencode',
    label: 'OpenCode',
    permissions: ['default', 'read-only'],
    ...over,
  });
const open = () => click($('[aria-label="Change permissions"]'));
const rows = () => $$('[role=menuitemradio]');
const row = (name: string) => rows().find((r) => r.querySelector('.menu-title')?.textContent === name)!;

test('the agent’s modes with no permission row sit in a Mode group and are set on the machine at once', async () => {
  reset();
  session.hostAcp = modes('mopilot-ask');
  const m = await mount(picker());
  try {
    await open();
    assert.deepEqual(
      rows().map((r) => r.querySelector('.menu-title')!.textContent),
      ['Read-only', 'Ask for approval', 'Build'],
    );
    await click(row('Build'));
    assert.deepEqual(asked, [['c', { modeId: 'build' }]]);
    assert.deepEqual(changes, [['c', { hostPermission: null }]]);
  } finally {
    await m.unmount();
  }
});

test('in the agent’s own mode the trigger names it and no permission row is checked; a setting is set as a setting', async () => {
  reset();
  state.chatConfig.c = { hostOwnMode: 'box' };
  session.hostAcp = setting('build');
  const m = await mount(picker({ permissions: [] }));
  try {
    assert.match(m.host.textContent!, /Build/);
    await open();
    assert.equal(row('Build').getAttribute('aria-checked'), 'true');
    assert.equal(m.host.textContent!.includes('Applies from the next message'), false);
    await click(row('Build'));
    assert.deepEqual(asked, [['c', { configId: 'mode', value: 'build' }]]);
  } finally {
    await m.unmount();
  }
});

test('an own mode the lane has not listed is still named, and a pick made since shows instead', async () => {
  for (const [acp, name] of [
    [modes('mystery'), 'mystery'],
    [modes(null), 'Agent mode'],
    [modes('mopilot-ask'), 'Ask for approval'],
  ] as const) {
    reset();
    state.chatConfig.c = { hostOwnMode: 'box' };
    session.hostAcp = acp;
    const m = await mount(picker());
    try {
      assert.equal($('[aria-label="Change permissions"]').textContent, name);
    } finally {
      await m.unmount();
    }
  }
  reset();
  state.chatConfig.c = { hostOwnMode: 'box', hostPermission: { hostId: 'box', harness: 'opencode', value: 'read-only' } };
  const m = await mount(picker());
  try {
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Read-only');
  } finally {
    await m.unmount();
  }
});

test('without the agent’s quirks here no mode can be told from a permission, so none is listed', async () => {
  reset();
  state.basicHarnesses = [];
  session.hostAcp = modes('build');
  const m = await mount(picker({ permissions: [] }));
  try {
    assert.equal(m.host.querySelector('button'), null);
  } finally {
    await m.unmount();
  }
});

test('a refusal is one line, with Use <mode> only when the rules name a mode this agent takes', async () => {
  reset();
  answer = { ok: false, line: 'Box keeps it fixed.', mode: 'read-only' };
  assert.equal(await chooseHostMode('c', { modeId: 'build' }, where), false);
  const [line, kind, opts] = toasts.pop();
  assert.deepEqual([line, kind, opts.action.label], ['Box keeps it fixed.', 'error', 'Use Read-only']);
  opts.action.run();
  assert.deepEqual(changes.pop(), ['c', { hostPermission: { hostId: 'box', harness: 'opencode', value: 'read-only' } }]);
  for (const mode of ['full-access', undefined]) {
    answer = { ok: false, line: 'No.', mode };
    await chooseHostMode('c', { modeId: 'build' }, where);
    assert.equal(toasts.pop()[2].action, undefined);
  }
  answer = new Error('the bridge is gone');
  assert.equal(await chooseHostMode('c', { modeId: 'build' }, where), false);
  assert.match(toasts.pop()[0], /the bridge is gone/);
  assert.deepEqual(changes, []);
});

test('with Plan on as a setting, a permission row changes the setting at once; the read-only row is Plan itself', async () => {
  reset();
  session.hostAcp = setting('plan');
  const m = await mount(picker());
  try {
    await open();
    await click(row('Read-only'));
    assert.equal(asked.length, 0);
    await open();
    await click(row('Ask for approval'));
    assert.deepEqual(asked, [['c', { configId: 'mode', value: 'mopilot-ask' }]]);
  } finally {
    await m.unmount();
  }
});

test('a pick made while a mode change is on its way stays', async () => {
  reset();
  const newer = { hostId: 'box', harness: 'opencode', value: 'default' };
  const done = chooseHostMode('c', { modeId: 'build' }, where);
  state.chatConfig.c = { hostPermission: newer };
  assert.equal(await done, true);
  assert.deepEqual(changes, []);
});

let seen: ReturnType<typeof useComposerPlan>;
function Probe() {
  seen = useComposerPlan('c', false, { harness: null, basic: 'opencode' });
  return h('i');
}
const planned = async (current: string, run: () => unknown) => {
  session.hostAcp = setting(current);
  const m = await mount(h(Probe));
  try {
    await run();
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    await m.unmount();
  }
};

test('Plan that is only a setting is turned on and off on the machine, back to the mode before it, and read from the lane', async () => {
  reset();
  await planned('build', () => {
    assert.deepEqual([seen.planMode, seen.planOffWhy], [false, null]);
    assert.equal(seen.setPlanMode(false), undefined, 'already off');
    seen.setPlanMode(true);
  });
  assert.deepEqual(asked.pop(), ['c', { configId: 'mode', value: 'plan' }]);
  await planned('plan', () => {
    assert.equal(seen.planMode, true);
    seen.setPlanMode(false);
  });
  assert.deepEqual(asked.pop(), ['c', { configId: 'mode', value: 'build' }]);
  assert.deepEqual(sessions, [], 'no Plan flag is kept for a message to carry');
  // an agent with no permission list on the row still switches
  machines = [{ id: 'box', agents: [] }];
  await planned('build', () => void seen.setPlanMode(true));
  assert.equal(asked.length, 1);
});

test('a Plan entered elsewhere is left for the mode that asks; with none known the person is told where to choose', async () => {
  reset();
  state.chatConfig = {};
  session.hostAcp = setting('plan');
  const { setHostPlanSetting } = await import('../src/session/hostChatMode.ts');
  await setHostPlanSetting('other', setting('plan') as any, 'mode', false, where);
  assert.deepEqual(asked.pop(), ['other', { configId: 'mode', value: 'mopilot-ask' }]);
  state.basicHarnesses = [];
  assert.equal(await setHostPlanSetting('third', setting('plan') as any, 'mode', false, where), false);
  assert.equal(toasts.pop()[0], NO_PLAN_EXIT);
  // turned on from a session that says no current mode: nothing to go back to
  await setHostPlanSetting('third', null, 'mode', true, where);
  assert.deepEqual(asked.pop(), ['third', { configId: 'mode', value: 'plan' }]);
});

test('the mode kept for leaving Plan belongs to the agent it was read from, not to the next one the chat runs', async () => {
  reset();
  state.chatConfig = {};
  const { setHostPlanSetting } = await import('../src/session/hostChatMode.ts');
  await setHostPlanSetting('switched', setting('build') as any, 'mode', true, where);
  state.basicHarnesses = [{ id: 'kimi', permissionModes: { 'mopilot-ask': 'default' } }];
  await setHostPlanSetting('switched', setting('plan') as any, 'mode', false, { ...where, agent: 'kimi' });
  assert.deepEqual(asked.pop(), ['switched', { configId: 'mode', value: 'mopilot-ask' }]);
});
