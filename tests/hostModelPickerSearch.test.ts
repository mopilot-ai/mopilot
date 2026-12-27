// The model search on a machine chat's picker (the layout test's rig): the machine's agents searched together; the rest is This Mac's two-level picker fed by the machine (#4907): the chip is the agent's mark, the model with its version and the effort; the head holds one line; the.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, fire, mockTsx, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative, installNativeStub } from './support/ports/native.ts';
import { favoriteKey } from '../src/harness/modelSearch.ts';

installNativeStub(
  fakeNative({ host: { access: async () => true, signin: async (hostId: string, id: string) => void calls.push(['signin', hostId, id]) } }),
);
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
// what the Host's Claude catalog sends today: names without versions, the version in the description, no default effort
const claudeModels = (defaultText = 'Use the default model (currently Opus 5.5) · $5/$25') => [
  { id: 'default', name: 'Default (recommended)', default: true, efforts: LEVELS, defaultEffort: null, description: defaultText },
  { id: 'opus', name: 'Opus', default: false, efforts: LEVELS, defaultEffort: null, description: 'Opus 5.5 · Best for complex work' },
  { id: 'sonnet', name: 'Sonnet', default: false, efforts: LEVELS, defaultEffort: null, description: 'Sonnet 5.5 · Everyday' },
  { id: 'claude-opus-4-1', name: 'Opus 4.1', default: false, efforts: LEVELS, defaultEffort: null, description: 'Pinned' },
];
const pick = { id: 'box', name: 'Box', path: '/remote' };
let state: any = { newChatHost: pick, chatConfig: {} };
let machines: any[] = [];
const calls: any[] = [];
const draft = { pick, want: 'claude', choice: { harness: 'claude' } };
mockSource('src/store/core.ts', {
  toast: () => undefined,
  useStore: (sel: any) => sel(state),
  set: (patch: any) => {
    const p = typeof patch === 'function' ? patch(state) : patch;
    state = { ...state, ...p };
  },
});
mockSource('src/store/chats.ts', { chatBasicHarness: () => 'host-claude' });
mockSource('src/store/projects.ts', {
  setChatConfig: (id: string, patch: any) => {
    state.chatConfig[id] = { ...state.chatConfig[id], ...patch };
  },
});
mockSource('src/store/panes.ts', { navigate: (...a: any[]) => void calls.push(['navigate', ...a]) });
const mark = (id: string) => ({
  type: 'span',
  props: { className: 'harness-icon', 'data-h': id },
  key: null,
  ref: null,
  $$typeof: Symbol.for('react.transitional.element'),
});
mockTsx(new URL('../src/components/harnessPicker/badges.tsx', import.meta.url), {
  HarnessIcon: ({ h: id }: any) => mark(id),
  BasicHarnessIcon: ({ id }: any) => mark(id),
});
mockSource('src/store/session/useSession.ts', {
  useSessionField: (_id: string, pickField: (x: any) => unknown) => pickField({ pendingSwitch: null }),
  setSession: async () => undefined,
});
mockSource('src/store/machineChatSwitch.ts', {
  agentOfKind: (kind: unknown) => (typeof kind === 'string' && kind ? kind.replace(/^acp:/, '') : null),
  switchMachineChat: async (...a: any[]) => (calls.push(['switchMachineChat', ...a]), null),
  dropMachineSwitch: async () => undefined,
});
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines }) });
mockSource('src/session/useHostAgentChoice.ts', { useHostAgentChoice: () => draft });
const { createElement: h } = await import('react');
const { HostModelPicker } = await import('../src/components/composer/HostModelPicker.tsx');
const chip = () => $('button[aria-label="Select model"]');
const agent = (id: string, label: string, st: string, over: Record<string, unknown> = {}) => ({
  id,
  label,
  state: st,
  reason: st === 'signin' ? 'Sign in on Box' : st === 'missing' ? `Not installed on Box` : '',
  ...over,
});
const LOGIN = {
  id: 'a',
  label: 'me@work.com',
  state: 'ok',
  limited: false,
  billing: 'subscription',
  active: true,
  usage: [{ label: '5h', usedPercent: 84, resetsAt: null }],
};
const CLAUDE = () => agent('claude', 'Claude Code', 'ready', { models: claudeModels(), logins: [LOGIN] });
function setup(agents: unknown[]) {
  state = { newChatHost: pick, chatConfig: {} };
  calls.length = 0;
  machines = [{ id: 'box', name: 'Box', agents }];
}
/** The popover on its harness list. */
async function openList() {
  await click(chip());
  const title = $('button[aria-label="Select harness and model"]');
  if (title) await click(title);
}

test("the search over a machine's agents lists their models, hides the agent rows while typing, and picking one saves it", async () => {
  setup([CLAUDE()]);
  const m = await mount(h(HostModelPicker, { threadId: null, hostId: 'box' }));
  try {
    await openList();
    const field = $('input[aria-label="Search models"]') as HTMLInputElement;
    assert.ok(field);
    const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
    set.call(field, 'sonet');
    await fire(field, new (window as any).Event('input', { bubbles: true }));
    assert.equal($('.hp-row[data-harness]'), null, 'the agent rows give way to the results');
    assert.deepEqual(
      $$('.mp-model .menu-title').map((r) => r.textContent),
      ['Sonnet 5.5'],
    );
    await click($('.mp-model [role=menuitemradio]'));
    assert.equal(state.newChatHost.selection.model, 'sonnet');
  } finally {
    await m.unmount();
  }
});

const field = () => $('input[aria-label="Search models"]') as HTMLInputElement;
const typeInto = async (text: string) => {
  const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
  set.call(field(), text);
  await fire(field(), new (window as any).Event('input', { bubbles: true }));
};
const OPENCODE = [
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', default: true, efforts: [], defaultEffort: null },
  { id: 'openai/gpt-5', name: 'GPT-5', default: false, efforts: [], defaultEffort: null },
];
const CODEX = [
  { id: 'fake-model-1', name: 'Fake Model One', default: true, efforts: ['high'], defaultEffort: 'high' },
  { id: 'fake-model-2', name: 'Fake Model Two', default: false, efforts: ['high'], defaultEffort: 'high' },
];

test('favorites starred on This Mac show on a machine where the id is the same: Claude Code and Codex by their own ids, an ACP agent without its acp: prefix; a model the machine does not list takes no row', async () => {
  setup([CLAUDE(), agent('codex', 'Codex', 'ready', { models: CODEX }), agent('opencode', 'opencode', 'ready', { models: OPENCODE })]);
  // the keys This Mac's own feed writes: its ACP agents are `acp:opencode` there
  state.prefs = {
    modelFavorites: [
      favoriteKey('acp:opencode', 'openai/gpt-5'),
      favoriteKey('codex', 'fake-model-2'),
      favoriteKey('claude', 'sonnet'),
      favoriteKey('claude', 'claude-fable-9'),
      favoriteKey('codex', 'gpt-on-this-mac-only'),
    ],
  };
  const m = await mount(h(HostModelPicker, { threadId: null, hostId: 'box' }));
  try {
    await openList();
    assert.ok($$('.hp-head').some((e) => e.textContent === 'Favorites'));
    assert.deepEqual(
      $$('.mp-model .menu-title').map((r) => r.textContent),
      ['GPT-5', 'Fake Model Two', 'Sonnet 5.5'],
    );
    assert.deepEqual(
      $$('.mp-num').map((r) => r.textContent),
      ['⌘1', '⌘2', '⌘3'],
    );
    assert.ok($('.hp-row'), 'the agent rows stay below');
  } finally {
    await m.unmount();
  }
});

test("a machine's agent that is still checking or could not be checked, and a machine that is offline or connecting, say so; No models found waits", async () => {
  setup([
    CLAUDE(),
    agent('codex', 'Codex', 'signin', { reason: 'Checking…', models: [] }),
    agent('opencode', 'opencode', 'ready', { models: [], unsure: true, reason: 'Could not check' }),
    agent('agy', 'Antigravity', 'ready', { models: [] }),
  ]);
  const m = await mount(h(HostModelPicker, { threadId: null, hostId: 'box' }));
  try {
    await openList();
    await typeInto('zzzzzz');
    assert.deepEqual(
      $$('.mp-note').map((r) => r.textContent),
      ["Couldn't load opencode modelsRetry", 'Loading Antigravity models', 'Loading Codex models'],
    );
    assert.equal($('.menu-empty'), null);
    await click($('.mp-note .hp-mini'));
    machines[0] = { ...machines[0], status: 'offline' };
    await m.render(h(HostModelPicker, { threadId: null, hostId: 'box' }));
    assert.equal($('.mp-note').textContent, 'Box is offline');
    machines[0] = { ...machines[0], connecting: 'connecting' };
    await m.render(h(HostModelPicker, { threadId: null, hostId: 'box' }));
    assert.equal($('.mp-note').textContent, 'Connecting to Box');
    // every agent answered: nothing found is said
    setup([CLAUDE()]);
    await m.render(h(HostModelPicker, { threadId: null, hostId: 'box' }));
    await typeInto('zzzzzy');
    assert.equal($('.menu-empty').textContent, 'No models found');
  } finally {
    await m.unmount();
  }
});

test("typing on the machine picker's first view opens its list with the text in the field", async () => {
  setup([CLAUDE()]);
  state.newChatHost = { ...pick, selection: { hostId: 'box', harness: 'claude', model: 'opus', effort: 'high' } };
  const m = await mount(h(HostModelPicker, { threadId: null, hostId: 'box' }));
  try {
    await click(chip());
    const pop = $('.effort-pop');
    await fire(pop, new (window as any).KeyboardEvent('keydown', { key: 'o', bubbles: true, cancelable: true }));
    assert.equal(field().value, 'o');
    assert.ok($$('.mp-model .menu-title').some((e) => e.textContent === 'Opus 5.5'));
    await typeInto('opus');
    await fire(field(), new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(state.newChatHost.selection.model, 'opus');
  } finally {
    await m.unmount();
  }
});

test("in a chat on a machine, a result of another agent there goes through the chat's own move to that agent", async () => {
  setup([CLAUDE(), agent('codex', 'Codex', 'ready', { models: CODEX })]);
  const m = await mount(h(HostModelPicker, { threadId: 'chat-1', hostId: 'box' }));
  try {
    await openList();
    await typeInto('model two');
    await click($('.mp-model [role=menuitemradio]'));
    const move = calls.find((c) => c[0] === 'switchMachineChat')!;
    assert.equal(move[1], 'chat-1');
    assert.equal(move[2].agent, 'codex');
    assert.equal(move[2].model, 'fake-model-2');
  } finally {
    await m.unmount();
  }
});

test("the search lists a signed-out agent of the machine as one row, and its Sign in starts the same sign-in as the agent row's", async () => {
  setup([CLAUDE(), agent('gemini', 'Gemini', 'signin')]);
  const m = await mount(h(HostModelPicker, { threadId: null, hostId: 'box' }));
  try {
    await openList();
    await typeInto('gemini');
    await click($('[data-harness="gemini"] .hp-mini'));
    assert.deepEqual(calls, [['signin', 'box', 'gemini']]);
  } finally {
    await m.unmount();
  }
});
