// Settings → Agents: one row per installed harness (the rows themselves:
// tests/harnessRows.test.ts), with Update all, Prefer newest version, the route notes and the way to accounts.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount, click, fakeStore, settingsStubs } from './support/harness-ui-kit.ts';
import { defaultHarnessExports } from './support/default-harness-fakes.ts';
import { stubStore } from './support/stubs.ts';
import { useFakeNative } from './support/ports/native.ts';

const { createElement: h, act } = await import('react');
const calls: any[][] = [];
let status: Record<string, any> = {};
let views: Record<string, any> = {};
let fresh = 0;
let models: Record<string, any[]> = {};
const store = fakeStore<any>({ prefs: {}, basicHarnesses: [], accounts: { accounts: [] }, claudeChats: {} });
stubStore({
  useStore: store.useStore,
  toastFailure: (title: string) => (error: Error) => calls.push(['error', title, error.message]),
  navigate: (r: any) => calls.push(['navigate', r]),
  ...defaultHarnessExports(store.get, (p) => store.set((s: any) => ({ prefs: { ...s.prefs, ...p } }))),
});
mock.module('../src/session/harness/select.ts', {
  namedExports: {
    useHarnessStatus: (h: string) => status[h],
    useHarnessAccounts: (h: string) => views[h],
    useHarnessModels: (h: string) => models[h] ?? [],
    selectionFor: (h: string, s: any = store.get()) => ({ model: s.prefs.selection?.[h] ?? null, effort: s.prefs.efforts?.[h] ?? null }),
    setSelection: (...a: any[]) => calls.push(['setSelection', ...a]),
  },
});
// how new chats start is its own (tests/newChatStart.test.ts): here the rows that save it
const startMode = (s: any) => (s.prefs.newChatStart === 'default' ? 'default' : 'last');
mock.module('../src/session/newChatStart.ts', {
  namedExports: {
    newChatStartMode: (s: any) => startMode(s),
    setNewChatStart: (mode: string) => {
      calls.push(['setNewChatStart', mode]);
      store.set((s: any) => ({ prefs: { ...s.prefs, newChatStart: mode } }));
    },
    setNewChatDefault: (harness: string, model: string | null, effort: string | null) => {
      calls.push(['setNewChatDefault', harness, model, effort]);
      store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness, model, effort } } }));
    },
  },
});
mock.module('../src/session/harness/acp.ts', { namedExports: { useFreshBasics: () => (fresh += 1) } });
mock.module('../src/components/harness/HarnessRows.tsx', {
  namedExports: {
    HarnessRow: ({ h: k }: any) => h('button', { 'data-harness-row': k }),
    BasicRow: ({ b }: any) => h('button', { 'data-harness-row': `acp:${b.id}` }),
  },
});
mock.module('../src/components/pages/Settings.tsx', { namedExports: settingsStubs });
// the Update all bar is its own (tests/harnessUpdatesBar.test.ts)
mock.module('../src/components/harness/HarnessUpdatesBar.tsx', {
  namedExports: { HarnessUpdatesBanner: () => h('i', { 'data-banner': true }), HarnessUpdatesFoot: () => h('i', { 'data-foot': true }) },
});
// the route note's own behavior is in tests/harnessRouteUI.test.ts; here only that every row has one under it
mock.module('../src/components/harness/RouteNotice.tsx', {
  namedExports: { RouteNotice: ({ harness, label }: any) => h('aside', { 'data-route-notice': harness, 'data-label': label }) },
});
const { AllHarnesses } = await import('../src/components/harness/AllHarnesses.tsx');

const basic = (p: any) => ({
  id: 'oc',
  label: 'opencode',
  state: 'admitted',
  reason: null,
  bin: null,
  version: '1.18',
  authMethods: [],
  login: null,
  ...p,
});
const text = (el: Element | null | undefined) => el?.textContent ?? '';

beforeEach(() => {
  calls.length = 0;
  status = { codex: { state: 'ready' }, claude: { state: 'ready' } };
  views = { codex: { active: null, accounts: [], multi: true }, claude: { active: null, accounts: [], multi: true } };
  models = {};
});

test('the list: every first-class harness, then every installed basic harness, and the way to accounts; read afresh on open', async () => {
  store.set({
    basicHarnesses: [
      basic({}),
      basic({ id: 'g', label: 'Gemini', state: 'missing' }),
      basic({ id: 'k', label: 'Kimi', state: 'checking' }),
    ],
  });
  fresh = 0;
  const r = await mount(h(AllHarnesses, { ids: ['codex', 'claude'] }));
  assert.ok(fresh > 0);
  assert.deepEqual(
    [...r.host.querySelectorAll('[data-harness-row]')].map((e) => e.getAttribute('data-harness-row')),
    ['codex', 'claude', 'acp:oc', 'acp:k'],
  );
  // one not installed is offered under Install another harness instead, as a basic one is
  status.codex = { state: 'missing' };
  await r.render(h(AllHarnesses, { ids: ['codex', 'claude'] }));
  assert.deepEqual(
    [...r.host.querySelectorAll('[data-harness-row]')].map((e) => e.getAttribute('data-harness-row')),
    ['claude', 'acp:oc', 'acp:k'],
  );
  status.codex = { state: 'ready' };
  await r.render(h(AllHarnesses, { ids: ['codex', 'claude'] }));
  // under each row (siblings: a row is a button) its route note; a version is on the harness's own page, not here;
  // what new chats use above the list, then Update all, when it last checked below
  const rows = [
    ['codex', 'Codex'],
    ['claude', 'Claude Code'],
    ['acp:oc', 'opencode'],
    ['acp:k', 'Kimi'],
  ];
  assert.equal(r.host.querySelector('[data-harness-version], .hver'), null);
  assert.deepEqual(
    [...r.host.querySelectorAll('[data-harness-row] + [data-route-notice]')].map((e) => [
      e.getAttribute('data-route-notice'),
      e.getAttribute('data-label'),
    ]),
    rows,
  );
  // the list first, then the page's own settings: one row each, the way to accounts a row of its own, not a footer pill
  assert.ok(r.host.querySelector('section [data-banner] + .hrows + [data-foot]'));
  assert.deepEqual(
    [...r.host.querySelectorAll('section + .group .row b')].map((e) => text(e)),
    ['Prefer newest version', 'Accounts & billing'],
  );
  assert.equal(r.host.querySelector('.hrows-foot'), null);
  await click([...r.host.querySelectorAll('.group .row')].find((e) => text(e.querySelector('b')) === 'Accounts & billing'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'accounts' }]);
  await r.unmount();
});

test('highest CLI version keeps the approved preference, reports a refusal, and offers a retry', async (t) => {
  let patch: (set: Record<string, unknown>, unset: string[]) => Promise<boolean> = async () => false;
  useFakeNative(t, { prefs: { patch: (set: Record<string, unknown>, unset: string[]) => patch(set, unset) } });
  store.set({ prefs: { defaultHarness: 'codex' }, basicHarnesses: [] });
  const r = await mount(h(AllHarnesses, { ids: ['codex', 'claude'] }));
  try {
    const control = () => r.host.querySelector('button[role="switch"]')!;
    assert.match(r.host.textContent ?? '', /Prefer newest version/);
    assert.equal(control().getAttribute('aria-checked'), 'false');
    await click(control());
    assert.equal(control().getAttribute('aria-checked'), 'false');
    assert.deepEqual(calls.splice(0), [['error', "Couldn't save CLI version selection", 'The change was refused.']]);
    patch = async (set, unset) => {
      assert.deepEqual([set, unset], [{ preferHighestCli: true }, []]);
      return true;
    };
    await click(control());
    assert.equal(control().getAttribute('aria-checked'), 'false', 'the renderer awaits main’s published preference');
    await act(async () => store.set({ prefs: { defaultHarness: 'codex', preferHighestCli: true } }));
    assert.equal(control().getAttribute('aria-checked'), 'true');
  } finally {
    await r.unmount();
    store.set({ prefs: {}, basicHarnesses: [] });
  }
});
