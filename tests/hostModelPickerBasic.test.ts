// A machine chat on opencode or Antigravity reads as a local one: its effort levels are named "Thinking off" / "Auto" and a model without effort has no slider (shared/host/basicEffort.mjs), and the account the Host reports shows as the account row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mockTsx, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';
import { agentsOf, modesOf } from '../shared/host/agentReadiness.mjs';
import { basicMachineModel } from '../shared/host/basicEffort.mjs';
import { accountLine } from '../src/lib/machinePicker.ts';

const pick = { id: 'box', name: 'Box', path: '/remote' };
let state: any = { newChatHost: pick, chatConfig: {} };
let machines: any[] = [];
let want = 'opencode';
mockSource('src/store/core.ts', { toast: () => undefined, useStore: (sel: any) => sel(state), set: () => undefined });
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

test('basicMachineModel orders levels off, auto, then the model’s own, defaults to auto, and drops a lone no-variant level', () => {
  const m = basicMachineModel(model(['high', 'default', 'none'], 'high'));
  assert.deepEqual(m.efforts, ['none', 'default', 'high']);
  assert.equal(m.defaultEffort, 'default');
  assert.deepEqual(basicMachineModel(model(['default'])).efforts, []);
  assert.equal(basicMachineModel(model(['default'])).defaultEffort, null);
  assert.equal(basicMachineModel(model(['low', 'high'], 'high')).defaultEffort, 'high');
  assert.equal(basicMachineModel(model(['low', 'high'], null)).defaultEffort, 'low');
});

test('opencode on a machine names its levels as a local chat does and the chip shows no word at Auto', async () => {
  reset({ id: 'opencode', models: [model(['none', 'default', 'high'])], loginAccount: { email: 'a@b.co', plan: 'Pro' } });
  const m = await open();
  try {
    assert.equal($('.model-btn .model-effort'), null, 'Auto names nothing on the chip');
    const text = $('.effort-pop')!.textContent!;
    assert.equal($('.effort-name')!.textContent, 'Auto', 'the no-variant level is Auto, never Default');
    assert.equal($$('.effort-dot').length, 3, 'off, auto and high');
    assert.equal($('[role="slider"]')!.getAttribute('aria-valuenow'), '1', 'at Auto, between off and high');
    assert.equal($('.hp-account-name')!.textContent, 'a@b.co');
    assert.equal($('.hp-account-note')!.textContent, 'Pro');
    assert.equal(text.includes('Signed in'), false);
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

test('a new chat on a machine reached over ssh draws the terminal agents it is given under the machine’s own; a chat, or a machine reached another way, draws none', async () => {
  const asked: string[][] = [];
  const terminalRows = (o: { close: () => void; agents: readonly { id: string }[] }) => {
    asked.push(o.agents.map((x) => x.id));
    return h('button', { className: 'terminal-rows', onClick: o.close });
  };
  const list = async (hostId: string, threadId: string | null, rows?: typeof terminalRows) => {
    reset({ id: 'opencode', models: [model(['default'])], loginAccount: { plan: 'Pro' } });
    machines = machines.map((x) => ({ ...x, id: hostId }));
    state = { newChatHost: { ...pick, id: hostId }, chatConfig: {} };
    const m = await mount(
      h(
        'div',
        { 'data-composer-chat': 'a', 'data-composer-main': 'true' },
        h(HostModelPicker, { threadId, hostId, ...(rows ? { terminalRows: rows } : {}) }),
      ),
    );
    await click($('button[aria-label="Select model"]'));
    // a chat whose agent this window does not know opens on the list itself
    if (!$('.hp-harnesses')) await click($('.hp-account')!);
    assert.ok($('.hp-harnesses'));
    return m;
  };
  for (const [hostId, threadId, rows, drawn] of [
    ['ssh:me@box', null, terminalRows, 1],
    ['ssh:me@box', null, undefined, 0],
    ['relay:box', null, terminalRows, 0],
    ['ssh:me@box', 'a', terminalRows, 0],
  ] as const) {
    asked.length = 0;
    const m = await list(hostId, threadId, rows);
    try {
      assert.equal($$('.hp-harnesses .terminal-rows').length, drawn, JSON.stringify([hostId, threadId, !!rows]));
      if (drawn) {
        // the rows read the machine's own agents, and a pick closes the whole picker
        assert.deepEqual(asked.at(-1), ['opencode']);
        await click($('.terminal-rows')!);
        assert.equal($('.hp-harnesses'), null);
      } else assert.deepEqual(asked, []);
    } finally {
      await m.unmount();
    }
  }
});
