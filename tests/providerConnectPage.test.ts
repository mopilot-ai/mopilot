// A harness's own Settings page when its server connects providers (src/components/harness/basic/Page.tsx): "Models from" and Add
// provider stand where Account was (no Account row, no More), and one Default model select takes Free and the window from the
// harness's data, not its names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { store, OtherHarnesses, harness, h, act, render, byText } from './support/other-harnesses-harness.ts';
import { until } from './support/pages-kit.ts';
import { useFakeNative } from './support/ports/native.ts';

const { loadProviderModels } = await import('../src/session/harness/providerModels.ts');

const free = {
  id: 'opencode',
  name: 'OpenCode Zen',
  connected: true,
  methods: [],
  models: 8,
  builtin: true,
  removable: false,
  via: null,
  last4: null,
  popular: null,
};
const claude = {
  id: 'anthropic',
  name: 'Anthropic',
  connected: true,
  methods: [],
  models: 5,
  builtin: false,
  removable: true,
  via: 'key',
  last4: null,
  popular: null,
};
const oc = (over: Record<string, unknown> = {}) =>
  harness({
    id: 'opencode',
    label: 'opencode',
    login: true,
    signInOptional: true,
    providerConnect: true,
    authMethods: [{ id: 'opencode-login', name: 'Login with opencode' }],
    catalog: {
      configOptions: [
        {
          id: 'model',
          category: 'model',
          type: 'select',
          currentValue: 'opencode/big-pickle',
          options: [
            { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
            { value: 'opencode/paid', name: 'OpenCode/Paid Free' },
            { value: 'anthropic/sonnet', name: 'Anthropic/Sonnet' },
          ],
        },
      ],
    },
    ...over,
  });

test('its page has an Account section of sources with Add provider last, and a Default model select with Free from the data', async (t) => {
  useFakeNative(t, {
    providers: {
      list: async () => [free, claude],
      logo: async () => null,
      catalog: async () => [
        { id: 'opencode/big-pickle', free: true, context: 200000 },
        { id: 'opencode/paid', free: false, context: 1048576 },
      ],
    },
  });
  store.setState({ prefs: {}, basicSignIns: {}, basicHarnesses: [oc()] });
  const v = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  await until('the sources', () => v.host.querySelectorAll('[data-provider]').length === 2);
  const heads = [...v.host.querySelectorAll('section h3')].map((e) => e.textContent);
  assert.deepEqual(heads, ['Account', 'Defaults'], "the same two sections as Claude Code's page");
  for (const gone of ['Models from', 'Free models need no sign-in', 'More', 'Connect a provider', 'Providers'])
    assert.equal(v.host.textContent!.includes(gone), false, `${gone} is gone`);
  assert.equal(v.host.querySelector('.acct-add')!.textContent!.trim(), 'Add provider');
  await until('the models', () => [...v.host.querySelectorAll('[data-row="Default model"] option')].some((o) => o.textContent === 'Paid'));
  assert.deepEqual(
    [...v.host.querySelectorAll('[data-row="Default model"] option')].map((o) => o.textContent),
    ['Big Pickle · Free', 'Paid', 'Anthropic/Sonnet'],
  );
  await v.unmount();
});

test('Default model puts plan sub-provider models (such as opencode-go) first and distinguishes them from base models', async (t) => {
  useFakeNative(t, {
    providers: {
      list: async () => [free],
      logo: async () => null,
      catalog: async () => [
        { id: 'opencode/deepseek-v4.1-flash', free: false, context: 128000 },
        { id: 'opencode-go/deepseek-v4.1-flash', free: false, context: 128000 },
      ],
    },
  });
  await loadProviderModels('opencode', true);
  store.setState({
    prefs: {},
    basicSignIns: {},
    basicHarnesses: [
      oc({
        catalog: {
          configOptions: [
            {
              id: 'model',
              name: 'Model',
              category: 'model',
              type: 'select',
              currentValue: 'opencode-go/deepseek-v4.1-flash',
              options: [
                { value: 'opencode/deepseek-v4.1-flash', name: 'opencode/DeepSeek V4.1 Flash 1017' },
                { value: 'opencode-go/deepseek-v4.1-flash', name: 'opencode-go/DeepSeek V4.1 Flash 1017' },
              ],
            },
          ],
        },
      }),
    ],
  });
  const v = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  await until('the default model options', () => v.host.querySelectorAll('[data-row="Default model"] option').length === 2);
  assert.deepEqual(
    [...v.host.querySelectorAll<HTMLOptionElement>('[data-row="Default model"] option')].map((o) => [o.value, o.textContent]),
    [
      ['opencode-go/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash 1017 · Go'],
      ['opencode/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash 1017'],
    ],
  );
  await v.unmount();
});

test('its plan limits, when read, stand under the sources', async (t) => {
  useFakeNative(t, { providers: { list: async () => [free], logo: async () => null, catalog: async () => [] } });
  const now = Date.now();
  store.setState({
    prefs: {},
    basicSignIns: {},
    basicHarnesses: [oc()],
    basicUsage: {
      readable: ['opencode'],
      usage: {
        opencode: {
          windows: [{ label: '5h', usedPercent: 38, resetsAt: null }],
          at: now,
          attemptedAt: now,
          fetchState: 'success',
          fetchError: null,
          plan: null,
        },
      },
    },
  });
  const v = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  await until('the row', () => !!v.host.querySelector('[data-row="Plan limits"]'));
  assert.match(v.host.querySelector('[data-row="Plan limits"]')!.textContent!, /62% left/);
  assert.equal(v.host.querySelector('.acct-add')!.textContent!.trim(), 'Add provider');
  // a read that failed says so beside the last windows
  await act(async () =>
    store.setState({
      basicUsage: {
        readable: ['opencode'],
        usage: {
          opencode: {
            windows: [{ label: '5h', usedPercent: 38, resetsAt: null }],
            at: now,
            attemptedAt: now,
            fetchState: 'error',
            fetchError: 'offline',
            plan: null,
          },
        },
      },
    }),
  );
  assert.match(v.host.querySelector('[data-row="Plan limits"] i')!.textContent!, /Couldn't refresh \(offline\)/);
  await v.unmount();
  store.setState({ basicUsage: { readable: [], usage: {} } });
});

test('a harness whose server connects nothing, or one that is not ready, keeps its account row', async (t) => {
  useFakeNative(t, { providers: { list: async () => [free], logo: async () => null, catalog: async () => [] } });
  store.setState({ prefs: {}, basicSignIns: {}, basicHarnesses: [oc({ providerConnect: undefined })] });
  const plain = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  assert.equal(plain.host.querySelector('[data-provider-connect], [data-provider]'), null);
  assert.ok(byText(plain.host, 'Connect a provider'));
  await plain.unmount();
  store.setState({ basicHarnesses: [oc({ state: 'signin' })] });
  const down = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  assert.equal(down.host.querySelector('[data-provider]'), null);
  await down.unmount();
});
