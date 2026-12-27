// A machine chat on opencode or Antigravity reads as a local one: its effort levels are named "Thinking off" and the model's own, its no-variant Default is the bar's first stop, and a model without effort has no slider (shared/host/basicEffort.mjs); the account the Host reports shows as the account row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, fire, mockTsx, mount, setRect } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';
import { agentsOf, modesOf } from '../shared/host/agentReadiness.mjs';
import { basicMachineModel } from '../shared/host/basicEffort.mjs';
import { accountLine } from '../src/harness/machinePicker.ts';

const pick = { id: 'box', name: 'Box', path: '/remote' };
let state: any = { newChatHost: pick, chatConfig: {} };
let machines: any[] = [];
let want = 'opencode';
mockSource('src/store/core.ts', {
  toast: () => undefined,
  useStore: (sel: any) => sel(state),
  set: (next: any) => {
    state = typeof next === 'function' ? next(state) : { ...state, ...next };
  },
});
mockSource('src/store/chats.ts', { chatBasicHarness: () => null });
mockSource('src/store/projects.ts', { setChatConfig: () => undefined });
mockSource('src/store/panes.ts', { navigate: () => undefined });
const mark = { type: 'span', props: { className: 'mark' }, key: null, ref: null, $$typeof: Symbol.for('react.transitional.element') };
mockTsx(new URL('../src/components/harnessPicker/badges.tsx', import.meta.url), { HarnessIcon: () => mark, BasicHarnessIcon: () => mark });
mockTsx(new URL('../src/components/accounts/presentation.tsx', import.meta.url), { AccountAvatar: () => mark });
mockSource('src/store/session/useSession.ts', { useSessionField: () => null, setSession: async () => undefined });
mockSource('src/store/machineChatSwitch.ts', {
  agentOfKind: () => null,
  switchMachineChat: async () => null,
  dropMachineSwitch: async () => undefined,
});
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines }) });
mockSource('src/session/useHostAgentChoice.ts', { useHostAgentChoice: () => ({ pick, want, choice: { harness: want } }) });
installNative(fakeNative({ host: { access: async () => true } }));
const { createElement: h } = await import('react');
const { HostModelPicker } = await import('../src/components/composer/HostModelPicker.tsx');

const model = (efforts: string[], defaultEffort: string | null = null) => ({ id: 'm', name: 'M', default: true, efforts, defaultEffort });
function reset(agent: any) {
  want = agent.id;
  state = { newChatHost: pick, chatConfig: {} };
  machines = [{ id: 'box', name: 'Box', installable: [], agents: [{ label: agent.id, state: 'ready', ...agent }] }];
}
const open = async () => {
  const m = await mount(
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' })),
  );
  await click($('button[aria-label="Select model"]'));
  return m;
};

test('basicMachineModel orders the levels off then the model’s own, keeps a no-variant Default apart as its default, and drops a lone one', () => {
  const m = basicMachineModel(model(['high', 'default', 'none'], 'high'));
  assert.deepEqual(m.efforts, ['none', 'high']);
  assert.equal(m.defaultEffort, 'default');
  assert.deepEqual(basicMachineModel(model(['default'])).efforts, []);
  assert.equal(basicMachineModel(model(['default'])).defaultEffort, null);
  assert.equal(basicMachineModel(model(['low', 'high'], 'high')).defaultEffort, 'high');
  assert.equal(basicMachineModel(model(['low', 'high'], null)).defaultEffort, 'low');
});

test('opencode on a machine names its levels as a local chat does, with Default its first stop and no word on the chip', async () => {
  reset({ id: 'opencode', models: [model(['none', 'default', 'high'])], loginAccount: { email: 'a@b.co', plan: 'Pro' } });
  const tree = () =>
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' }));
  const m = await mount(tree());
  try {
    await click($('button[aria-label="Select model"]'));
    assert.equal($('.model-btn .model-effort'), null, 'Default names nothing on the chip');
    const text = $('.effort-pop')!.textContent!;
    // the no-variant choice is a stop of its own before the levels, never one of them
    const zone = $('.effort-zone.lead');
    assert.equal(zone.textContent, 'Default');
    assert.ok(zone.classList.contains('on'));
    assert.equal($$('.effort-dot').length, 2, 'off and high are the levels');
    assert.equal($('.effort-thumb'), null, 'no level has the thumb at Default');
    const slider = $('[role="slider"]');
    assert.equal(slider.getAttribute('aria-valuenow'), '0');
    assert.equal(slider.getAttribute('aria-valuetext'), 'Default');
    assert.equal($('.effort-name'), null, 'the head names the model only');
    // the zone and a level are picked from the bar: left of the levels is Default, inside them a level
    setRect($('.effort-levels'), { left: 20, width: 200, height: 28 });
    const down = async (clientX: number) => {
      const e = new (window as any).MouseEvent('pointerdown', { bubbles: true, clientX, buttons: 1 });
      Object.assign(e, { pointerId: 1 });
      await fire($('[role="slider"]'), e);
      await m.render(tree());
    };
    await down(220);
    assert.equal(state.newChatHost.selection.effort, 'high');
    assert.equal($('.effort-thumb').textContent, 'High');
    // from a level, the zone is the way back to the agent's own default
    await down(4);
    assert.equal(state.newChatHost.selection.effort, 'default');
    // a saved Default is a choice the model offers, not an effort it lost: the chip keeps the model and the bar stays reachable
    assert.doesNotMatch($('.model-btn')!.textContent!, /unavailable/);
    assert.ok($('.effort-zone.lead').classList.contains('on'));
    assert.equal($('.effort-thumb'), null);
    // from Default, the arrows begin at the first level (thinking off)
    await fire($('.effort-pop')!, new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(state.newChatHost.selection.effort, 'none');
    assert.equal($('.hp-account-name')!.textContent, 'a@b.co');
    assert.equal($('.hp-account-note')!.textContent, 'Pro');
    assert.equal(text.includes('Signed in'), false);
  } finally {
    await m.unmount();
  }
});

test('a Default the agent lists as "Default" is saved as it gave it, and is no unavailable effort', async () => {
  reset({ id: 'opencode', models: [model(['low', 'Default'], 'low')] });
  const tree = () =>
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' }));
  const m = await mount(tree());
  try {
    await click($('button[aria-label="Select model"]'));
    // the agent lists a Default: the machine starts there, whatever level its Host reports
    assert.ok($('.effort-zone.lead').classList.contains('on'));
    // a level, then the zone again: the saved Default is the agent's own string, not the lowercase constant
    await fire($('.effort-pop')!, new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await m.render(tree());
    assert.equal(state.newChatHost.selection.effort, 'low');
    setRect($('.effort-levels'), { left: 20, width: 200, height: 28 });
    const e = new (window as any).MouseEvent('pointerdown', { bubbles: true, clientX: 4, buttons: 1 });
    Object.assign(e, { pointerId: 1 });
    await fire($('[role="slider"]'), e);
    await m.render(tree());
    assert.equal(state.newChatHost.selection.effort, 'Default');
    assert.ok($('.effort-zone.lead').classList.contains('on'));
    assert.doesNotMatch($('.model-btn')!.textContent!, /unavailable/);
  } finally {
    await m.unmount();
  }
});

test('a model with no effort has no slider, and an agent without an account has no account row', async () => {
  reset({ id: 'antigravity', models: [model(['default'])] });
  const m = await open();
  try {
    assert.equal($$('[role="slider"]').length, 0);
    assert.equal($('.hp-account'), null);
  } finally {
    await m.unmount();
  }
});

test('a Host account and modes map to the row: email/name/plan kept as text, Plan only where a plan mode is advertised', () => {
  const [a, b, c] = agentsOf(
    [
      {
        id: 'opencode',
        detected: true,
        signedIn: true,
        account: { email: 'x@y.z' },
        acp: { modes: { currentModeId: 'build', availableModes: [{ id: 'build' }, { id: 'plan' }] } },
      },
      {
        id: 'antigravity',
        detected: true,
        signedIn: true,
        account: { email: 5, name: ' ' } as any,
        acp: { configOptions: [{ id: 'm', options: [{ value: 'a' }, { options: [{ value: 'b' }] }] }] },
      },
      { id: 'claude', detected: true, signedIn: true, loginAccount: { name: 'N', plan: 'Max' }, planMode: true },
    ],
    'Box',
  );
  assert.deepEqual(a.loginAccount, { email: 'x@y.z' });
  assert.equal(a.planMode, true);
  assert.equal(b.loginAccount, undefined);
  assert.equal(b.planMode, undefined);
  assert.deepEqual(c.loginAccount, { name: 'N', plan: 'Max' });
  assert.equal(c.planMode, true);
  assert.deepEqual(modesOf(undefined), { plan: false });
  assert.deepEqual(modesOf({ modes: { availableModes: 'x' }, configOptions: 'y' }), { plan: false });
  // opencode's plan may be a config option's value, flat or inside a group
  assert.equal(modesOf({ configOptions: [{ id: 'mode', options: [{ value: 'build' }, { value: 'Plan' }] }] }).plan, true);
  assert.equal(modesOf({ configOptions: [{ id: 'mode', options: [{ options: [{ value: 'plan' }] }] }] }).plan, true);
});

test('accountLine names the email, else the name, else the plan; the plan is the note beside an email or a name; nothing named is no row', () => {
  assert.deepEqual(accountLine({ email: 'a@b.co', name: 'N', plan: 'Pro' }), { name: 'a@b.co', email: 'a@b.co', note: 'Pro' });
  assert.deepEqual(accountLine({ name: 'N', plan: 'Max' }), { name: 'N', email: null, note: 'Max' });
  assert.deepEqual(accountLine({ name: 'N' }), { name: 'N', email: null, note: null });
  assert.deepEqual(accountLine({ plan: 'Pro' }), { name: 'Pro', email: null, note: null });
  assert.equal(accountLine({}), null);
  assert.equal(accountLine(undefined), null);
});

test('the account row of a plan-only agent shows its mark, and opens the harness list', async () => {
  reset({ id: 'opencode', models: [model(['default'])], loginAccount: { plan: 'Pro' } });
  const m = await open();
  try {
    assert.equal($('.hp-account-name')!.textContent, 'Pro');
    assert.equal($('.hp-account-note'), null);
    await click($('.hp-account')!);
    assert.ok($('.hp-harnesses'), 'the harness list opens');
  } finally {
    await m.unmount();
  }
});

test('the effort keys open a machine chat’s effort view and step its model through the levels', async () => {
  reset({ id: 'opencode', models: [model(['none', 'high'])] });
  const tree = () =>
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' }));
  const m = await mount(tree());
  const key = async (name: string, detail?: unknown) => {
    await fire(window as any, new (window as any).CustomEvent(name, { detail }));
    await m.render(tree());
  };
  try {
    // the model starts at its first level
    await key('step-effort', { delta: 1 });
    assert.equal(state.newChatHost.selection.effort, 'high');
    await key('step-effort', { delta: 1 });
    assert.equal(state.newChatHost.selection.effort, 'high', 'nothing above the top level');
    await key('step-effort', { delta: -1 });
    assert.equal(state.newChatHost.selection.effort, 'none');
    await key('open-effort-picker');
    assert.ok($('.effort-pop'));
  } finally {
    await m.unmount();
  }
});

test('the effort keys do nothing while the saved effort is one the model lost, and step down from beyond the top', async () => {
  reset({ id: 'opencode', models: [model(['none', 'high'])] });
  const tree = () =>
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' }));
  const m = await mount(tree());
  const key = async (name: string, detail?: unknown) => {
    await fire(window as any, new (window as any).CustomEvent(name, { detail }));
    await m.render(tree());
  };
  try {
    state.newChatHost = { ...state.newChatHost, selection: { hostId: 'box', harness: 'opencode', model: 'm', effort: 'gone-level' } };
    await m.render(tree());
    assert.match($('.model-btn')!.textContent!, /unavailable/);
    await key('step-effort', { delta: -1 });
    assert.equal(state.newChatHost.selection.effort, 'gone-level', 'no levels to step');
    // a model that offers Ultra: from there, one step down is the level below
    reset({ id: 'opencode', models: [model(['low', 'high', 'ultra'])] });
    state.newChatHost = { ...state.newChatHost, selection: { hostId: 'box', harness: 'opencode', model: 'm', effort: 'ultra' } };
    await m.render(tree());
    await key('step-effort', { delta: -1 });
    assert.equal(state.newChatHost.selection.effort, 'high');
  } finally {
    await m.unmount();
  }
});

test('the effort keys do nothing for a machine whose agent lists no models', async () => {
  reset({ id: 'opencode', models: [] });
  const tree = () =>
    h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, h(HostModelPicker, { threadId: null, hostId: 'box' }));
  const m = await mount(tree());
  try {
    await fire(window as any, new (window as any).CustomEvent('step-effort', { detail: { delta: 1 } }));
    await fire(window as any, new (window as any).CustomEvent('open-effort-picker'));
    await m.render(tree());
    assert.equal(state.newChatHost.selection, undefined);
  } finally {
    await m.unmount();
  }
});
