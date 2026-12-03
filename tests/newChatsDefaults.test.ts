// Settings → General → New chats: the harness and model new chats use, how they start and the default's thinking effort.
// The rows save through the session's own pieces (tests/newChatStart.test.ts); here what each row shows and writes.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount, fakeStore, settingsStubs } from './support/harness-ui-kit.ts';
import { defaultHarnessExports } from './support/default-harness-fakes.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h, act } = await import('react');
const calls: any[][] = [];
let status: Record<string, any> = {};
let views: Record<string, any> = {};
let fresh = 0;
let models: Record<string, any[]> = {};
const store = fakeStore<any>({ basicHarnesses: [], accounts: { accounts: [] }, claudeChats: {} });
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
const { NewChatsGroup, DefaultHarnessSelect } = await import('../src/components/harness/NewChatsDefaults.tsx');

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

test('New chats use picks a model, which sets its harness too; the saved harness shows its own model or default', async () => {
  const opts = (host: HTMLElement) => [...host.querySelectorAll('option')].map((o) => `${o.value}=${o.textContent}`);
  const m = (id: string, p: any = {}) => ({ id, label: id.toUpperCase(), defaultEffort: 'medium', efforts: [], fast: false, ...p });
  models = {
    codex: [m('gpt', { isDefault: true }), m('mini'), m('old', { more: true })],
    claude: [m('opus', { isDefault: true, defaultEffort: 'high' })],
  };
  store.set({ prefs: { defaultHarness: 'codex' }, basicHarnesses: [basic({ id: 'opencode', label: 'opencode' })] });
  const r = await mount(h(DefaultHarnessSelect));
  // pinned versions stay in the picker's More versions; basic harnesses go by name
  assert.deepEqual(opts(r.host), [
    'codex::gpt=Codex · GPT',
    'codex::mini=Codex · MINI',
    'claude::opus=Claude Code · OPUS',
    'acp:opencode=opencode',
  ]);
  assert.equal(r.host.querySelector('select')!.value, 'codex::gpt');
  // the saved harness's own pick
  await act(async () => store.set({ prefs: { defaultHarness: 'codex', selection: { codex: 'mini' } } }));
  assert.equal(r.host.querySelector('select')!.value, 'codex::mini');
  const select = r.host.querySelector('select')!;
  await act(async () => {
    select.value = 'claude::opus';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(store.get().prefs.defaultHarness, 'claude');
  // the fixed default remembers it, and while new chats follow the last used it is Claude's next model too
  assert.deepEqual(calls.slice(-2), [
    ['setNewChatDefault', 'claude', 'opus', 'high'],
    ['setSelection', 'claude', { model: 'opus', effort: 'high' }, null],
  ]);
  // a basic harness sets no model
  calls.length = 0;
  await act(async () => {
    select.value = 'acp:opencode';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(store.get().prefs.defaultHarness, 'acp:opencode');
  assert.deepEqual(calls, [['setNewChatDefault', 'acp:opencode', null, null]]);
  await r.unmount();
  // a saved model that no longer exists, with no default listed: the harness by name
  models = { codex: [m('mini')], claude: [] };
  store.set({ prefs: { defaultHarness: 'codex', selection: { codex: 'gone' } }, basicHarnesses: [] });
  const gone = await mount(h(DefaultHarnessSelect));
  assert.equal(gone.host.querySelector('select')!.value, 'codex');
  assert.deepEqual(opts(gone.host), ['codex::mini=Codex · MINI', 'claude=Claude Code', 'codex=Codex']);
  await gone.unmount();
  store.set({ prefs: {}, basicHarnesses: [] });
});

test('New chats use lists only harnesses that can start a chat, and still names a saved one that cannot', async () => {
  const opts = (host: HTMLElement) =>
    [...host.querySelector('select')!.querySelectorAll('option')].map((o) => `${o.value}=${o.textContent}`);
  const desc = (host: HTMLElement) => text(host.querySelector('.row i'));
  const set = (p: any) => act(async () => store.set(p));
  store.set({
    prefs: { defaultHarness: 'acp:opencode' },
    basicHarnesses: [basic({ id: 'opencode', label: 'opencode' }), basic({ id: 'kimi', label: 'Kimi Code', state: 'signin' })],
  });
  // Codex left for its first chat can start one; Claude Code signed out cannot
  status = { codex: { state: 'detecting', idle: true }, claude: { state: 'signin' } };
  const r = await mount(h(NewChatsGroup));
  const select = r.host.querySelector('select')!;
  assert.equal(select.value, 'acp:opencode');
  assert.deepEqual(opts(r.host), ['codex=Codex', 'acp:opencode=opencode']);
  assert.equal(desc(r.host), '');
  await act(async () => {
    select.value = 'codex';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(store.get().prefs.defaultHarness, 'codex');
  // ready, and an API key, both can start one
  status = { codex: { state: 'ready' }, claude: { state: 'apikey' } };
  await set({ prefs: { defaultHarness: 'claude' } });
  assert.deepEqual(opts(r.host), ['codex=Codex', 'claude=Claude Code', 'acp:opencode=opencode']);
  // saved but signed out: listed by name, and it says what new chats start in instead
  await set({ prefs: { defaultHarness: 'acp:kimi' } });
  assert.equal(r.host.querySelector('select')!.value, 'acp:kimi');
  assert.deepEqual(opts(r.host).at(-1), 'acp:kimi=Kimi Code');
  assert.equal(desc(r.host), 'Kimi Code isn’t signed in; new chats start in Codex');
  await r.unmount();
  // a harness page's select (#1880) offers the same harnesses, every first-class one by default
  const page = await mount(h(DefaultHarnessSelect));
  assert.deepEqual(opts(page.host), ['codex=Codex', 'claude=Claude Code', 'acp:opencode=opencode', 'acp:kimi=Kimi Code']);
  await page.unmount();
  store.set({ prefs: {}, basicHarnesses: [] });
});

test("an open new-chat draft's harness pick never changes the note on the saved default", async () => {
  const desc = (host: HTMLElement) => text(host.querySelector('.row i'));
  const set = (p: any) => act(async () => store.set(p));
  // the saved default runs; the draft picked one that cannot (opencode is not installed)
  store.set({ prefs: { defaultHarness: 'claude' }, basicHarnesses: [], newChatHarnessPick: 'acp:opencode' });
  const all = await mount(h(NewChatsGroup));
  assert.equal(desc(all.host), '');
  // the saved default itself failing still says what runs instead
  await set({ prefs: { defaultHarness: 'acp:kimi' }, newChatHarnessPick: 'claude' });
  assert.equal(desc(all.host), 'Kimi Code isn’t installed; new chats start in Codex');
  await all.unmount();
  store.set({ prefs: {}, basicHarnesses: [], newChatHarnessPick: null });
});

test('Start new chats with: the last used, or always the default above with its own thinking effort', async () => {
  const m = (id: string, p: any = {}) => ({ id, label: id.toUpperCase(), defaultEffort: 'medium', efforts: [], fast: false, ...p });
  models = {
    codex: [
      m('gpt', { isDefault: true, efforts: ['low', 'medium', 'xhigh'] }),
      m('mini', { efforts: ['low', 'high'], defaultEffort: 'high' }),
    ],
    claude: [m('opus', { isDefault: true })],
  };
  store.set({ prefs: { defaultHarness: 'codex', selection: { codex: 'mini' } }, basicHarnesses: [] });
  const r = await mount(h(NewChatsGroup));
  const rows = () => [...r.host.querySelectorAll('.row')].map((row) => text(row.querySelector('b')));
  const selectOf = (title: string) =>
    [...r.host.querySelectorAll('.row')].find((row) => text(row.querySelector('b')) === title)!.querySelector('select')!;
  const change = (el: HTMLSelectElement, value: string) =>
    act(async () => {
      el.value = value;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  // following the last used: no effort of its own, and the default shows the harness's last pick
  assert.deepEqual(rows(), ['New chats use', 'Start new chats with']);
  assert.equal(selectOf('Start new chats with').value, 'last');
  assert.equal(selectOf('New chats use').value, 'codex::mini');
  await change(selectOf('Start new chats with'), 'default');
  assert.deepEqual(calls.at(-1), ['setNewChatStart', 'default']);
  // a fixed default for another harness: nothing of its own to show yet
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'claude', model: 'opus', effort: null } } })),
  );
  assert.deepEqual(rows(), ['New chats use', 'Start new chats with']);
  // its own: its model in the select, and its effort beside it
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'codex', model: 'gpt', effort: 'xhigh' } } })),
  );
  assert.equal(selectOf('New chats use').value, 'codex::gpt');
  assert.equal(selectOf('Thinking effort').value, 'xhigh');
  assert.deepEqual(
    [...selectOf('Thinking effort').querySelectorAll('option')].map((o) => o.textContent),
    ['Low', 'Medium', 'Extra high'],
  );
  calls.length = 0;
  await change(selectOf('Thinking effort'), 'low');
  assert.deepEqual(calls, [['setNewChatDefault', 'codex', 'gpt', 'low']]);
  // an effort the model doesn't offer shows its default; a model gone shows the harness's default model's
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'codex', model: 'mini', effort: 'xhigh' } } })),
  );
  assert.equal(selectOf('Thinking effort').value, 'high');
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'codex', model: null, effort: null } } })),
  );
  assert.equal(selectOf('Thinking effort').value, 'medium');
  calls.length = 0;
  await change(selectOf('Thinking effort'), 'xhigh');
  assert.deepEqual(calls, [['setNewChatDefault', 'codex', 'gpt', 'xhigh']]);
  // picking a model sets the fixed default only: the next new chat is set from it, not from a pick here
  calls.length = 0;
  await change(selectOf('New chats use'), 'codex::mini');
  assert.deepEqual(calls, [['setNewChatDefault', 'codex', 'mini', 'high']]);
  // a model with no default effort of its own: none is chosen for it, and the select says so rather than guess a level
  models.codex = [m('gpt', { isDefault: true, efforts: ['low', 'high'], defaultEffort: null })];
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'codex', model: 'gpt', effort: null } } })),
  );
  assert.equal(selectOf('Thinking effort').value, '');
  assert.equal(text(selectOf('Thinking effort').selectedOptions[0]), 'Not set');
  // a model with no effort levels: no effort row
  models.codex = [m('gpt', { isDefault: true })];
  await act(async () =>
    store.set((s: any) => ({ prefs: { ...s.prefs, newChatDefault: { harness: 'codex', model: 'gpt', effort: null } } })),
  );
  assert.deepEqual(rows(), ['New chats use', 'Start new chats with']);
  await r.unmount();
  store.set({ prefs: {}, basicHarnesses: [] });
});

test('Thinking effort on a model that names no default (Claude Code): Not set until a level is fixed, and Not set again stores none; a model with a default offers only its levels', async () => {
  const m = (id: string, p: any = {}) => ({ id, label: id.toUpperCase(), fast: false, ...p });
  models = {
    codex: [m('gpt', { isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' })],
    claude: [m('opus', { isDefault: true, efforts: ['low', 'high', 'max'], defaultEffort: null })],
  };
  const fix = (harness: string, model: string, effort: string | null) =>
    act(async () =>
      store.set((s: any) => ({ prefs: { ...s.prefs, defaultHarness: harness, newChatDefault: { harness, model, effort } } })),
    );
  store.set({
    prefs: { defaultHarness: 'claude', newChatStart: 'default', newChatDefault: { harness: 'claude', model: 'opus', effort: null } },
    basicHarnesses: [],
  });
  const r = await mount(h(NewChatsGroup));
  const effort = () =>
    [...r.host.querySelectorAll('.row')].find((row) => text(row.querySelector('b')) === 'Thinking effort')!.querySelector('select')!;
  const options = () => [...effort().querySelectorAll('option')].map((o) => `${o.value}=${o.textContent}`);
  const change = (value: string) =>
    act(async () => {
      const el = effort();
      el.value = value;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  // nothing fixed on a model that names no default: Not set is first, and it is the value
  assert.deepEqual(options(), ['=Not set', 'low=Low', 'high=High', 'max=Max']);
  assert.equal(effort().value, '');
  // a level chosen is stored as that effort, and is then the value
  calls.length = 0;
  await change('max');
  assert.deepEqual(calls, [['setNewChatDefault', 'claude', 'opus', 'max']]);
  assert.equal(effort().value, 'max');
  assert.equal(options()[0], '=Not set', 'Not set stays offered: it is the way back to no effort');
  // Not set again stores no effort (null, not an empty string)
  calls.length = 0;
  await change('');
  assert.deepEqual(calls, [['setNewChatDefault', 'claude', 'opus', null]]);
  assert.equal(store.get().prefs.newChatDefault.effort, null);
  assert.equal(effort().value, '');
  // a fixed effort the model no longer lists reads as none chosen too
  await fix('claude', 'opus', 'xhigh');
  assert.equal(effort().value, '');
  // a model with a default of its own (Codex): only its levels, on that default until one is fixed
  await fix('codex', 'gpt', null);
  assert.deepEqual(options(), ['low=Low', 'medium=Medium', 'high=High']);
  assert.equal(effort().value, 'medium');
  calls.length = 0;
  await change('high');
  assert.deepEqual(calls, [['setNewChatDefault', 'codex', 'gpt', 'high']]);
  assert.equal(effort().value, 'high');
  // a model whose reported default is not among its listed levels treats it as none chosen
  models = {
    codex: [m('gpt', { efforts: ['low', 'high'], defaultEffort: 'medium', isDefault: true })],
    claude: models.claude,
  };
  await fix('codex', 'gpt', null);
  assert.deepEqual(options(), ['=Not set', 'low=Low', 'high=High']);
  assert.equal(effort().value, '');
  await r.unmount();
  store.set({ prefs: {}, basicHarnesses: [] });
});

test('a harness picked by name while its models load keeps the model and effort it uses now', async () => {
  status = { codex: { state: 'ready' }, claude: { state: 'ready' } };
  models = { codex: [], claude: [] };
  store.set({ prefs: { defaultHarness: 'acp:opencode', selection: { claude: 'sonnet' }, efforts: { claude: 'low' } }, basicHarnesses: [] });
  const r = await mount(h(DefaultHarnessSelect));
  const select = r.host.querySelector('select')!;
  await act(async () => {
    select.value = 'claude';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.deepEqual(calls, [['setNewChatDefault', 'claude', 'sonnet', 'low']]);
  await r.unmount();
  store.set({ prefs: {}, basicHarnesses: [] });
});
