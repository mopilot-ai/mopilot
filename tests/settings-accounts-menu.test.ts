// Accounts UI: each harness's row in the profile menu, its account switcher, default harness and the way to
// Accounts & billing.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './support/pages-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import {
  setup,
  calls,
  ctl,
  resetCtl,
  responses,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  buttons,
  flush,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { HarnessAccountsMenu, BasicHarnessMenuRow } = await import('../src/components/accounts/Accounts.tsx');
const { resetDate } = await import('../src/harness/usageWindows.ts');

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
});
const find = (root: Element, label: string) => [...root.querySelectorAll('button')].find((b) => text(b) === label);

const acct = (p: any = {}) => ({
  id: 'a1',
  harness: 'codex',
  email: 'me@x.com',
  plan: 'Pro',
  kind: 'subscription',
  status: 'ok',
  left: 70,
  usage: { windows: [], at: null },
  ...p,
});

test('profile menu row: who it runs as, usage, the account switcher, adding, default harness and managing accounts', async () => {
  const refresh: string[] = [];
  ctl.parts.codex = {
    refreshUsage: async () => {
      refresh.push('codex');
    },
  };
  const a1 = acct(),
    a2 = acct({ id: 'a2', email: 'two@x.com', plan: null, status: 'expired' }),
    a3 = acct({ id: 'a3', email: 'three@x.com', plan: null, kind: 'apiKey' });
  ctl.harnessAccounts.codex = { active: a1, accounts: [a1, a2, a3], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.deepEqual(refresh, ['codex']);
  assert.equal(text(host.querySelector('.submenu-label')), 'Codex70% leftme@x.com · Pro');
  // the figure's meter draws what it says; with no window to date it, no reset date
  assert.equal(host.querySelector<HTMLElement>('.pmh-bar > span')!.style.width, '70%');
  assert.equal(host.querySelector('.pmh-reset'), null);
  assert.equal(text(host.querySelector('header')), 'Codex · 3 accounts');
  // the account in use is checked in the column on the left
  assert.equal(host.querySelectorAll('.acct-choice-check svg').length, 1);
  assert.ok(host.querySelectorAll('.menu-item')[0].querySelector('.acct-choice-check svg'));
  const items = [...host.querySelectorAll('.menu-item')];
  assert.equal(text(items[0]), 'MEme@x.comPro · 70% left');
  assert.equal(text(items[1]), 'TWtwo@x.comSign-in expired');
  assert.ok(items[1].querySelector('.acct-warn'));
  assert.equal(text(items[2]), 'THthree@x.comBilled per token');
  await click(items[1]);
  // picking a lapsed login chooses it, which signs it in again (harness/select.ts chooseAccount)
  const chosen = calls.filter((c) => c[0] === 'chooseAccount').at(-1)!;
  assert.equal(chosen[1].id, 'a2');
  await click(button(host, 'Add account…'));
  assert.deepEqual(calls.at(-1), ['addHarnessAccount', 'codex']);
  await click(button(host, 'Default for new chats'));
  assert.deepEqual(calls.at(-1), ['setPrefs', { defaultHarness: 'codex' }]);
  await click(button(host, 'Manage accounts…'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'accounts', tab: 'row:codex:a1' }]);
  await unmount();
});

test('profile menu row: a login the user paused says so beside its plan, and is still the one a click picks', async () => {
  const a1 = acct(),
    a2 = acct({ id: 'a2', email: 'two@x.com', paused: true });
  ctl.harnessAccounts.codex = { active: a1, accounts: [a1, a2], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  const items = [...host.querySelectorAll('.menu-item')];
  assert.equal(text(items[0]), 'MEme@x.comPro · 70% left');
  assert.equal(text(items[1]), 'TWtwo@x.comPro · Paused · 70% left');
  await click(items[1]);
  assert.equal(calls.filter((c) => c[0] === 'chooseAccount').at(-1)![1].id, 'a2');
  await unmount();
});

test('profile menu row: "Default for new chats" follows a basic harness picked as the default, and moves it back (#1293)', async () => {
  const a = acct();
  ctl.harnessAccounts.codex = { active: a, accounts: [a], multi: true };
  // opencode is the default: Codex is not checked
  useStore.setState({ prefs: { ...useStore.getState().prefs, defaultHarness: 'acp:opencode' } });
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  const item = () => button(host, 'Default for new chats')!;
  assert.equal(item().querySelector('[aria-label=Default]'), null);
  // choosing it makes Codex the default, replacing opencode
  await click(item());
  assert.deepEqual(calls.at(-1), ['setPrefs', { defaultHarness: 'codex' }]);
  await flush();
  assert.ok(item().querySelector('[aria-label=Default]'));
  await unmount();
});

test('profile menu row: a key with no email says what it is once', async () => {
  const k = acct({ email: null, plan: 'API key', kind: 'apiKey', left: null });
  ctl.harnessAccounts.codex = { active: k, accounts: [k], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.equal(text(host.querySelector('.submenu-label')), 'CodexAPI key');
  await unmount();
});

test('profile menu row: the email may end in an ellipsis, the plan always shows whole', async () => {
  const a = acct({ email: 'a.very.long.address@example.test', plan: 'Pro Lite' });
  ctl.harnessAccounts.codex = { active: a, accounts: [a], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  const line = host.querySelector('.submenu-label .acct-split')!;
  assert.equal(text(line.querySelector('.acct-split-who')), 'a.very.long.address@example.test');
  assert.equal(text(line.querySelector('.acct-split-plan')), '· Pro Lite');
  await unmount();
});

test('profile menu row: an active account without usage shows no shortcut', async () => {
  const a = acct({ plan: null, left: null });
  ctl.harnessAccounts.codex = { active: a, accounts: [a], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.equal(text(host.querySelector('.submenu-label')), 'Codexme@x.com');
  assert.equal(text(host.querySelector('.menu-item')), 'MEme@x.comUsage not available');
  await unmount();
});

test('profile menu row: Codex on MoPilot credits shows its balance where a plan shows what is left', async () => {
  const usage = { windows: [], at: null, balanceMicros: 12_340_000 };
  const credits = acct({ id: 'mp', email: null, plan: 'MoPilot credits', left: null, usage });
  ctl.harnessAccounts.codex = { active: credits, accounts: [credits], multi: true };
  let r = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.equal(text(r.host.querySelector('.submenu-label')), 'Codex$12.34 leftMoPilot credits');
  await r.unmount();
  // before the balance is read it says so, as the picker does
  const unread = acct({ ...credits, usage: { windows: [], at: null, balanceMicros: null } });
  ctl.harnessAccounts.codex = { active: unread, accounts: [unread], multi: true };
  r = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.equal(text(r.host.querySelector('.submenu-label')), 'CodexBalance unknownMoPilot credits');
  await r.unmount();
});

test("profile menu row: a ready basic harness shows its plan's figure where Claude Code and Codex show theirs", async () => {
  const window = { label: '5h', usedPercent: 38, resetsAt: Math.floor(Date.now() / 1000) + 7200 };
  responses['acp.usage'] = { readable: ['oc'], usage: { oc: { fetchState: 'success', at: Date.now(), plan: 'Go', windows: [window] } } };
  let r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  // the figure beside the name, its window's name quieter; under the state line, a meter with the date it resets
  const resets = resetDate(window);
  await until('the plan figure', () => text(r.host.querySelector('.submenu-label')) === `opencode62% left (5h)Ready${resets}`);
  assert.equal(text(r.host.querySelector('.pmh-window')), '(5h)');
  assert.equal(r.host.querySelector<HTMLElement>('.pmh-bar > span')!.style.width, '62%');
  assert.equal(r.host.querySelector('.pmh-figure.warn'), null);
  // opening the menu asks main for this harness's reading (main decides whether one is due)
  assert.deepEqual(
    calls.find((c) => c[0] === 'acp.usage'),
    ['acp.usage', 'oc', 'surface'],
  );
  await r.unmount();
  // a grouped window (Antigravity) keeps only its window name in the narrow slot, not the model-group prefix
  responses['acp.usage'] = {
    readable: ['oc'],
    usage: {
      oc: {
        fetchState: 'success',
        at: Date.now(),
        plan: 'Go',
        windows: [{ label: 'Gemini models · Weekly', usedPercent: 62, resetsAt: null }],
      },
    },
  };
  r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  await until('the grouped plan figure', () => text(r.host.querySelector('.submenu-label')) === 'opencode38% left (weekly)Ready');
  assert.ok(!text(r.host.querySelector('.submenu-label')).includes('Gemini models'));
  await r.unmount();
  // one that isn't ready shows its state alone and asks for no reading
  calls.length = 0;
  r = await render(h(BasicHarnessMenuRow, { b: basic('signin') as any }));
  assert.equal(text(r.host.querySelector('.menu-item')), 'opencodeNot signed in');
  assert.equal(
    calls.find((c) => c[0] === 'acp.usage'),
    undefined,
  );
  await r.unmount();
  // nothing read: no figure, never a zero
  responses['acp.usage'] = { readable: [], usage: {} };
  r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  await flush();
  assert.equal(text(r.host.querySelector('.submenu-label')), 'opencodeReady');
  await r.unmount();
});

test('profile menu row: warnings, signed-out states and the sign-in action', async () => {
  ctl.parts.claude = {
    refreshUsage: async () => {
      throw new Error('offline');
    },
  };
  const expired = acct({ id: 'c1', harness: 'claude', status: 'expired', plan: null });
  ctl.harnessAccounts.claude = { active: expired, accounts: [expired], multi: false };
  let r = await render(h(HarnessAccountsMenu, { h: 'claude' }));
  await flush();
  assert.equal(text(r.host.querySelector('.submenu-label')), 'Claude CodeSign-in expired');
  assert.equal(text(r.host.querySelector('header')), 'Claude Code account');
  assert.ok(find(r.host, 'Sign in with another account…'));
  await r.unmount();
  useStore.setState({ prefs: { ...useStore.getState().prefs, defaultHarness: 'claude' } });
  for (const [state, label] of [
    ['missing', 'Not installed'],
    ['detecting', 'Checking…'],
    ['signin', 'Not signed in'],
  ]) {
    ctl.status.claude = { state };
    ctl.harnessAccounts.claude = { active: null, accounts: [], multi: false };
    calls.length = 0;
    r = await render(h(HarnessAccountsMenu, { h: 'claude' }));
    assert.equal(text(r.host.querySelector('.submenu-label')), `Claude Code${label}`);
    if (state === 'missing') {
      assert.equal(find(r.host, 'Sign in…'), undefined);
      assert.ok(button(r.host, 'Default for new chats').disabled);
    } else {
      await click(button(r.host, 'Sign in…'));
      assert.deepEqual(calls.at(-1), ['signInHarness', 'claude']);
    }
    assert.ok(button(r.host, 'Default for new chats').querySelectorAll('svg').length >= 2);
    // with no account the link opens Accounts & billing itself
    await click(button(r.host, 'Manage accounts…'));
    assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'accounts' }]);
    await r.unmount();
  }
  ctl.parts.claude = { addsAccountDirectly: true };
  ctl.status.claude = { state: 'signin' };
  r = await render(h(HarnessAccountsMenu, { h: 'claude' }));
  await click(button(r.host, 'Sign in…'));
  assert.deepEqual(calls.at(-1), ['addHarnessAccount', 'claude']);
  await r.unmount();
});

test('profile menu row: a harness left for first use says when it starts, not "Checking…"', async () => {
  ctl.status.codex = { state: 'detecting', idle: true };
  ctl.harnessAccounts.codex = { active: null, accounts: [], multi: true };
  const { host, unmount } = await render(h(HarnessAccountsMenu, { h: 'codex' }));
  assert.equal(text(host.querySelector('.submenu-label')), 'CodexStarts on first use · Nothing runs until your first chat with it');
  await unmount();
});

const basic = (state: string) => ({
  id: 'oc',
  label: 'opencode',
  state,
  reason: null,
  bin: null,
  version: null,
  authMethods: [],
  login: null,
});

test('an installed basic harness that is not ready: its state, opening Other harnesses', async () => {
  for (const [state, line] of [
    // never signed in, or lapsed: both read true (#2034)
    ['signin', 'Not signed in'],
    ['unsupported', 'Not supported'],
    ['checking', 'Checking…'],
    ['off', 'Turned off'],
    ['missing', 'Not installed'],
  ]) {
    const r = await render(h(BasicHarnessMenuRow, { b: basic(state) as any }));
    const it = r.host.querySelector('.menu-item')!;
    assert.equal(r.host.querySelector('.submenu'), null);
    assert.equal(text(it), `opencode${line}`);
    assert.ok(it.querySelector('.acct-status.warn'));
    // only a sign-in it is waiting for gets the warning mark
    assert.equal(!!it.querySelector('.acct-warn'), state === 'signin');
    await click(it);
    assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'other-harnesses' }]);
    await r.unmount();
  }
});

const modelOption = (n: number, current = 'm1') => ({
  id: 'model',
  category: 'model',
  type: 'select',
  currentValue: current,
  options: Array.from({ length: n }, (_, i) => ({ value: `m${i + 1}`, name: `Model ${i + 1}` })),
});

test('a ready basic harness opens its models: the one new chats start on is checked, and picking one makes it that', async () => {
  ctl.basicSelection = { oc: [{ id: 'think', category: 'thought_level', type: 'boolean' }, modelOption(3, 'm2')] };
  const { host, unmount } = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  const label = host.querySelector('.submenu-label')!;
  assert.equal(text(label), 'opencodeReady');
  assert.ok(label.querySelector('[data-account="acp:oc"]'));
  assert.equal(!!label.querySelector('.acct-status.warn'), false);
  assert.equal(text(host.querySelector('header')), 'opencode models');
  const models = [...host.querySelectorAll('.menu-item[aria-checked]')];
  assert.deepEqual(
    models.map((m) => [text(m), m.getAttribute('aria-checked')]),
    [
      ['Model 1', 'false'],
      ['Model 2', 'true'],
      ['Model 3', 'false'],
    ],
  );
  // a short list is not put in a scrolling box
  assert.equal(host.querySelector('.menu-scroll'), null);
  await click(models[2]);
  const chosen = calls.filter((c) => c[0] === 'chooseBasicConfig').at(-1)!;
  assert.deepEqual([chosen[1], chosen[2], chosen[4], chosen[5]], [null, 'oc', 'model', 'm3']);
  // the default for new chats, and its settings
  useStore.setState({ prefs: { ...useStore.getState().prefs, defaultHarness: 'codex' } });
  await click(button(host, 'Default for new chats'));
  assert.deepEqual(calls.at(-1), ['setPrefs', { defaultHarness: 'acp:oc' }]);
  await flush();
  assert.ok(button(host, 'Default for new chats')!.querySelector('[aria-label=Default]'));
  await click(button(host, 'opencode settings…'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'other-harnesses' }]);
  await unmount();
});

test('a ready basic harness with many models scrolls them; one that lists none starts on its own default', async () => {
  ctl.basicSelection = { oc: [modelOption(9)] };
  let r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  assert.equal(r.host.querySelectorAll('.menu-scroll .menu-item[aria-checked]').length, 9);
  await r.unmount();
  // a refused or failed choice is noted, not thrown
  ctl.chooseBasicConfigError = new Error('boom');
  ctl.basicSelection = { oc: [modelOption(2)] };
  r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  await click(r.host.querySelectorAll('.menu-item[aria-checked]')[1]);
  await flush();
  await r.unmount();
  ctl.basicSelection = {};
  r = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  const none = button(r.host, 'Starts on its own default model')!;
  assert.ok(none.disabled);
  assert.equal(r.host.querySelectorAll('.menu-item[aria-checked]').length, 0);
  await r.unmount();
});

test('with Auto on for new chats no model is checked, and a model picked by hand ends Auto', async () => {
  ctl.basicSelection = { oc: [modelOption(2, 'm1')] };
  useStore.setState({ prefs: { ...useStore.getState().prefs, autoRouteNewChats: 'harness' } });
  const { host, unmount } = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  assert.ok(button(host, 'Auto picks the model for new chats')!.disabled);
  const models = () => [...host.querySelectorAll('.menu-item[aria-checked]')];
  assert.deepEqual(
    models().map((m) => m.getAttribute('aria-checked')),
    ['false', 'false'],
  );
  await click(models()[1]);
  assert.ok(calls.some((c) => c[0] === 'setPrefs' && c[1].autoRouteNewChats === null));
  assert.deepEqual(
    calls
      .filter((c) => c[0] === 'chooseBasicConfig')
      .at(-1)!
      .slice(4),
    ['model', 'm2'],
  );
  await flush();
  // Auto is off: the saved model is checked again and the note is gone
  assert.equal(buttons(host, 'Auto picks the model for new chats').length, 0);
  assert.equal(models()[0].getAttribute('aria-checked'), 'true');
  await unmount();
});

test('a ready basic harness with multiple providers groups plan sub-providers first and tags them in the profile menu', async (t) => {
  useFakeNative(t, {
    providers: {
      catalog: async () => [
        { id: 'opencode/big-pickle', free: true, providerName: 'OpenCode Zen', context: 200000 },
        { id: 'opencode-go/deepseek-v4.1-flash', free: false, providerName: 'OpenCode Go', context: 128000 },
      ],
    },
  });
  useStore.setState({ basicHarnesses: [{ ...basic('admitted'), providerConnect: true }] as any });
  ctl.basicSelection = {
    oc: [
      {
        id: 'model',
        category: 'model',
        type: 'select',
        currentValue: 'opencode-go/deepseek-v4.1-flash',
        options: [
          { value: 'opencode/big-pickle', name: 'opencode/Big Pickle' },
          { value: 'opencode/deepseek-v4.1-flash', name: 'opencode/DeepSeek V4.1 Flash 1017' },
          { value: 'opencode-go/deepseek-v4.1-flash', name: 'opencode-go/DeepSeek V4.1 Flash 1017' },
          { value: 'opencode-go/fallback-id', name: '' },
        ],
      },
    ],
  };
  const { host, unmount } = await render(h(BasicHarnessMenuRow, { b: basic('admitted') as any }));
  await until('the provider catalog', () => [...host.querySelectorAll('header')].some((x) => text(x) === 'OpenCode Go'));
  assert.deepEqual(
    [...host.querySelectorAll('header')].map((x) => text(x)),
    ['opencode models', 'OpenCode Go', 'OpenCode Zen'],
  );
  assert.deepEqual(
    [...host.querySelectorAll('.menu-item[aria-checked]')].map((m) => [text(m), m.getAttribute('aria-checked')]),
    [
      ['DeepSeek V4.1 Flash 1017 · Go', 'true'],
      ['fallback-id · Go', 'false'],
      ['Big Pickle · Free', 'false'],
      ['DeepSeek V4.1 Flash 1017', 'false'],
    ],
  );
  await unmount();
});
