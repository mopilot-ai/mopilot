// Auto in the composer's pickers (src/harness/autoRoute.ts, FirstTierPicker, rows.tsx): the Auto model row
// and the Auto row, what the model button says in Auto, and a pick by hand ending it, in a chat and for new chats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stubSlice } from './support/stubs.ts';

let storeRef: any;
const configs: any[] = [];
stubSlice('src/store/projects.ts', {
  setChatConfig: (id: string, patch: any) => {
    configs.push([id, patch]);
    storeRef.set((s: any) => ({ chatConfig: { ...s.chatConfig, [id]: { ...s.chatConfig?.[id], ...patch } } }));
  },
});
const f = await import('./support/harness-picker-ui/fixture.ts');
const {
  $,
  $$,
  click,
  flush,
  mount,
  mouse,
  store,
  fx,
  events,
  createElement,
  ModelPicker,
  openPicker,
  openHarnesses,
  row,
  item,
  last,
  EMPTY_SESSION,
} = f;
storeRef = store;
const { autoButtonLabel, autoModelRow, autoRunsOnPlan, codexRunsOnPlan, latestSavedDecision } = await import(
  '../src/session/harness/autoRoute.ts'
);

const modelsList = () => $$('.hp-models .menu-item').map((x) => x.textContent);
const globalRow = () => $$('.menu-item').find((x) => x.querySelector('.menu-title')?.textContent === 'Auto')!;
const label = () => $('[aria-label="Select model"] .model-name').textContent;
const effortShown = () => $('[aria-label="Select model"] .model-effort')?.textContent ?? null;
const lastConfig = () => configs.at(-1);

test('in a chat, Auto leads its own harness’s models; picking it turns Auto on', async () => {
  configs.length = 0;
  store.set({ harnessOf: { c: 'codex' }, chatConfig: {} });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  assert.deepEqual(modelsList(), ['Auto model', 'Old', 'New']);
  assert.equal(item('Auto model').getAttribute('aria-checked'), 'false');
  await click(item('Auto model'));
  assert.deepEqual(lastConfig(), ['c', { autoRoute: 'harness' }]);
  assert.ok(!$('.hp-models'), 'the picker closes');
  await m.unmount();
});

test('in Auto the button names the model the last message ran on, the effort panel says Auto picks it', async () => {
  store.set({ harnessOf: { c: 'codex' }, chatConfig: { c: { autoRoute: 'harness' } } });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal(label(), 'Auto');
  assert.equal(effortShown(), null);
  store.set({ sessions: { c: { ...EMPTY_SESSION, autoRoute: { mode: 'harness', model: 'new', effort: 'high', at: 1 } } } });
  await flush();
  assert.equal(label(), 'Auto · New');
  assert.equal(effortShown(), 'High');
  store.set({ sessions: { c: { ...EMPTY_SESSION, autoRoute: { mode: 'harness', model: 'new', at: 2 } } } });
  await flush();
  assert.equal(effortShown(), null);
  store.set({ sessions: { c: { ...EMPTY_SESSION, autoRoute: { mode: 'harness', fallback: true, reason: 'x', at: 3 } } } });
  await flush();
  assert.equal(label(), 'Auto');
  assert.equal(effortShown(), null);
  await openPicker();
  // no harness's effort panel in Auto: the head names the harness (the button already says Auto), and the note says what
  // Auto picks; no Fast, no effort bar, no reset
  assert.equal(document.querySelector('.effort-title')!.textContent!.trim(), 'Codex');
  assert.equal(document.querySelector('.effort-head')!.children.length, 1);
  assert.equal(document.querySelector('.effort-track'), null);
  assert.equal(document.querySelector('.hp-no-effort')!.textContent, 'Auto picks the model and effort for each message');
  assert.equal(document.querySelector('[aria-label="Reset to default"]'), null);
  await openHarnesses();
  assert.equal(item('Auto model').getAttribute('aria-checked'), 'true');
  assert.equal(item('Old').getAttribute('aria-checked'), 'false');
  // a model picked by hand ends Auto
  configs.length = 0;
  await click(item('Old'));
  assert.deepEqual(configs[0], ['c', { autoRoute: null }]);
  assert.equal(last('selection')?.[2].model, 'old');
  await m.unmount();
});

test('Auto leads the harness list, and cancels a waiting switch', async () => {
  configs.length = 0;
  store.set({
    harnessOf: { c: 'codex' },
    chatConfig: {},
    sessions: { c: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', model: 'new', modelLabel: 'New', effort: null } } },
  });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  assert.equal(globalRow().getAttribute('aria-checked'), 'false');
  // the switch target's models lead with Auto too: every harness offers its own
  assert.equal(modelsList()[0], 'Auto model');
  await mouse(row('Codex'), 'mousemove');
  await flush();
  assert.equal(modelsList()[0], 'Auto model');
  await click(item('Auto model'));
  assert.deepEqual(last('session'), ['session', 'c', { pendingSwitch: null }]);
  assert.deepEqual(lastConfig(), ['c', { autoRoute: 'harness' }]);
  // a switch waiting again is cancelled by Auto too
  store.set({ sessions: { c: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', model: 'new', modelLabel: 'New', effort: null } } } });
  events.length = 0;
  await openHarnesses();
  await click(globalRow());
  assert.deepEqual(last('session'), ['session', 'c', { pendingSwitch: null }]);
  assert.deepEqual(lastConfig(), ['c', { autoRoute: 'global' }]);
  await openHarnesses();
  assert.equal(globalRow().getAttribute('aria-checked'), 'true');
  // set apart from each harness's own Auto model: its own mark and line, like the harness rows
  assert.ok(globalRow().querySelector('.hp-icon svg'));
  assert.equal(globalRow().querySelector('.menu-desc')!.textContent, 'Picks the harness, model and effort for each message');
  assert.equal(label(), 'Auto');
  // its effort panel names no harness, and says Auto picks the harness too
  await click($('.hp-back'));
  assert.equal(document.querySelector('.effort-title')!.textContent!.trim(), 'All harnesses');
  assert.equal(document.querySelector('.hp-no-effort')!.textContent, 'Auto picks the harness, model and effort for each message');
  await m.unmount();
  // without a waiting switch nothing is cancelled
  store.set({ sessions: {}, chatConfig: {} });
  const n = await mount(createElement(ModelPicker, { threadId: 'c' }));
  events.length = 0;
  await openHarnesses();
  await click(globalRow());
  assert.equal(last('session'), undefined);
  await n.unmount();
});

test('in a chat, another harness offers its Auto: picking it confirms the switch, which turns Auto on there', async () => {
  configs.length = 0;
  events.length = 0;
  store.set({ harnessOf: { c: 'codex' }, chatConfig: {}, sessions: {} });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  await mouse(row('Claude Code'), 'mousemove');
  await flush();
  assert.equal(modelsList()[0], 'Auto model');
  await click(item('Auto model'));
  // asked first, on the model the harness would start on (unpinned), and nothing changes until it is confirmed
  assert.equal($('#ss-confirm').textContent, 'switch to claude');
  assert.equal($('#ss-confirm').getAttribute('data-model'), '');
  assert.equal(lastConfig(), undefined);
  await click($('#ss-cancel'));
  assert.equal(lastConfig(), undefined, 'a cancelled switch leaves Auto off');
  await openHarnesses();
  await mouse(row('Claude Code'), 'mousemove');
  await flush();
  await click(item('Auto model'));
  await click($('#ss-confirm'));
  await flush();
  const ps = last('session')?.[2].pendingSwitch;
  assert.equal(ps.harness, 'claude');
  assert.equal(ps.model, null);
  assert.equal(ps.modelLabel, 'Auto model', 'the switch chip names Auto');
  assert.deepEqual(lastConfig(), ['c', { autoRoute: 'harness' }]);
  assert.equal(last('selection'), undefined, 'Auto saves no model of its own');
  await m.unmount();
});

test('for new chats Auto is a pref, and picking it on another harness picks that harness for the draft', async () => {
  store.set({ prefs: { modelScopeHintSeen: true } });
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await click(item('Auto model'));
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: 'harness' }]);
  assert.equal(last('pick'), undefined);
  await openHarnesses();
  await mouse(row('Claude Code'), 'mousemove');
  await flush();
  await click(item('Auto model'));
  assert.deepEqual(last('pick'), ['pick', 'claude']);
  await openHarnesses();
  await click(globalRow());
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: 'global' }]);
  // a model picked by hand for new chats ends it
  await openHarnesses();
  await click(item('Old'));
  assert.deepEqual(events.filter((e) => e[0] === 'prefs').at(-1), ['prefs', { autoRouteNewChats: null }]);
  await m.unmount();
});

test('a MoMo chat offers neither Auto row', async () => {
  store.set({ harnessOf: { c: 'codex' }, momoModels: { c: { model: 'old' } }, chatConfig: {} });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  assert.ok(!modelsList().includes('Auto model'));
  assert.equal(globalRow(), undefined);
  await m.unmount();
  store.set({ momoModels: {} });
});

const CATALOG = {
  modes: null,
  configOptions: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'p/a',
      options: [
        { value: 'p/a', name: 'Model A' },
        { value: 'p/b', name: 'Model B' },
      ],
    },
    {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      currentValue: 'low',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' },
      ],
    },
  ],
};

test('a basic harness: Auto leads its model values, a pick by hand ends it, and Auto leads its list', async () => {
  store.set((s: any) => ({
    newBasic: 'opencode',
    basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
    prefs: { ...s.prefs, autoRouteNewChats: null },
  }));
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  assert.equal(label(), 'Model A');
  assert.equal(effortShown(), 'Low');
  await openHarnesses();
  const autoRow = () => $$('.menu-item').find((x) => x.querySelector('.menu-title')?.textContent === 'Auto model')!;
  assert.equal(autoRow().getAttribute('aria-checked'), 'false');
  assert.equal(item('Model A').getAttribute('aria-checked'), 'true');
  await click(autoRow());
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: 'harness' }]);
  assert.equal(label(), 'Auto');
  // Auto picks the effort too, so the button and the slider leave it out
  assert.equal(effortShown(), null);
  await openHarnesses();
  // in Auto the agent's current value is a turn's pick, not the chat's choice
  assert.equal(autoRow().getAttribute('aria-checked'), 'true');
  assert.equal(item('Model A').getAttribute('aria-checked'), 'false');
  // a model pick ends Auto
  events.length = 0;
  await click(item('Model B'));
  await flush();
  assert.ok(events.some((e) => e[0] === 'prefs' && e[1].autoRouteNewChats === null));
  // Auto has its own mark and the one check: no harness, row or model beside it is checked
  await openHarnesses();
  await click(globalRow());
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: 'global' }]);
  assert.ok(!$('[aria-label="Select model"] .harness-icon'), 'the button wears no harness mark');
  assert.ok($('[aria-label="Select model"] svg'));
  await openHarnesses();
  assert.equal(globalRow().getAttribute('aria-checked'), 'true');
  assert.equal($$('.menu-check svg').length, 1, 'only Auto is checked');
  // another harness picked by hand for new chats ends it
  await mouse(row('Codex'), 'mousemove');
  await click(item('Old'));
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: null }]);
  assert.deepEqual(last('pick'), ['pick', 'codex']);
  await m.unmount();
});

test('on a first-tier harness, a basic agent picked by hand ends Auto', async () => {
  store.set((s: any) => ({
    newBasic: null,
    newHarness: 'codex',
    basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
    prefs: { ...s.prefs, autoRouteNewChats: 'global' },
  }));
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Opencode'), 'click', { detail: 1 });
  assert.deepEqual(last('prefs'), ['prefs', { autoRouteNewChats: null }]);
  assert.deepEqual(last('pick'), ['pick', 'acp:opencode']);
  await m.unmount();
  // without Auto on, the pick changes no Auto setting
  store.set((s: any) => ({ prefs: { ...s.prefs, autoRouteNewChats: null } }));
  events.length = 0;
  const n = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Opencode'), 'click', { detail: 1 });
  assert.ok(!events.some((e) => e[0] === 'prefs' && 'autoRouteNewChats' in e[1]));
  await n.unmount();
  store.set({ basicHarnesses: [] });
});

test('a chat waiting on a switch to a basic harness: Auto cancels the switch', async () => {
  configs.length = 0;
  store.set({
    harnessOf: { b: 'codex' },
    basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
    chatConfig: {},
    sessions: { b: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', model: '', modelLabel: '', effort: null } } },
  });
  const m = await mount(createElement(ModelPicker, { threadId: 'b' }));
  // the target's own options stay while the switch waits: its effort, and its models in the list
  assert.equal(label(), 'Model A');
  await openHarnesses();
  await click(globalRow());
  assert.deepEqual(last('session'), ['session', 'b', { pendingSwitch: null }]);
  assert.deepEqual(lastConfig(), ['b', { autoRoute: 'global' }]);
  await m.unmount();
  store.set({ sessions: {} });
});

test('a Claude Code chat in Auto drops the API chip while it runs on a signed-in subscription login', async () => {
  const { publishClaudeKey } = await import('../src/harness/claudeKeyState.ts');
  // the fixture's live state (beforeEach replaces it, so it is read through the module)
  f.fx.status = { claude: { state: 'apikey' } };
  const plan = { active: 'k', autoSwitch: true, login: null, accounts: [{ id: 'a', loggedIn: true, authMethod: 'claude.ai' }] };
  store.set({ harnessOf: { c: 'claude' }, chatConfig: { c: { autoRoute: 'harness' } }, claudeAccounts: plan });
  publishClaudeKey({ set: true, hint: '1', mode: 'apiKey', baseUrl: null, cloudEnv: false, cloudDetected: false } as any);
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  assert.ok(!$('.api-chip'));
  // turned off in Settings: the chat pays as Claude Code is set to
  store.set((s: any) => ({ prefs: { ...s.prefs, autoPreferSubscription: false } }));
  await flush();
  assert.equal($('.api-chip')?.textContent, 'API');
  // chosen by hand: the chip stays
  store.set((s: any) => ({ prefs: { ...s.prefs, autoPreferSubscription: true }, chatConfig: { c: { autoRoute: null } } }));
  await flush();
  assert.equal($('.api-chip')?.textContent, 'API');
  await m.unmount();
});

test('the chip says what the chat is billed to, and where to change it', async () => {
  const { publishClaudeKey } = await import('../src/harness/claudeKeyState.ts');
  const { billedNote } = await import('../src/components/harnessPicker/billingChip.tsx');
  const key = (mode: string) =>
    publishClaudeKey({ set: false, hint: '', mode, baseUrl: null, cloudEnv: false, cloudDetected: false } as any);
  f.fx.status = { claude: { state: 'apikey' } };
  key('mopilot');
  store.set({ harnessOf: { c: 'claude' }, chatConfig: {} });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal($('.api-chip')?.textContent, 'Credits');
  // it opens Accounts & billing, where Pay with is
  await click($('.api-chip'));
  assert.deepEqual(events.at(-1), ['navigate', { name: 'settings', section: 'accounts' }]);
  key('apiKey');
  await flush();
  assert.equal($('.api-chip')?.textContent, 'API');
  await m.unmount();
  // Codex reads its own account pool, not Claude Code's key setting
  f.fx.status = { codex: { state: 'apikey' } };
  store.set({ harnessOf: { x: 'codex' }, chatConfig: {}, accounts: { active: 's1', accounts: [{ id: 's1', mopilot: true }] } });
  const x = await mount(createElement(ModelPicker, { threadId: 'x' }));
  assert.equal($('.api-chip')?.textContent, 'Credits');
  await x.unmount();
  assert.equal(billedNote('mopilot'), 'Billed to your MoPilot credits. Change it in Accounts & billing → Pay with.');
  assert.equal(billedNote('routed'), 'Billed per token by your own provider. Change it in Accounts & billing → Pay with.');
  assert.equal(billedNote('apiKey'), 'Billed per token to your API key. Change it in Accounts & billing → Pay with.');
  assert.equal(billedNote(undefined), 'Billed per token to your API key. Change it in Accounts & billing → Pay with.');
});

test('the chip survives the chat switching harness without a remount: the same hooks run either way', async () => {
  const { publishClaudeKey } = await import('../src/harness/claudeKeyState.ts');
  publishClaudeKey({ set: false, hint: '', mode: 'mopilot', baseUrl: null, cloudEnv: false, cloudDetected: false } as any);
  f.fx.status = { claude: { state: 'apikey' }, codex: { state: 'apikey' } };
  store.set({ harnessOf: { c: 'claude' }, chatConfig: {}, accounts: { active: 's1', accounts: [{ id: 's1', mopilot: false }] } });
  // the same ModelPicker instance, not a fresh one: a real harness switch never remounts the composer
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal($('.api-chip')?.textContent, 'Credits');
  store.set({ harnessOf: { c: 'codex' } });
  await m.render(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal($('.api-chip')?.textContent, 'API', "Codex's own account carries no credits here");
  store.set({ harnessOf: { c: 'claude' } });
  await m.render(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal($('.api-chip')?.textContent, 'Credits', 'back on Claude Code, its key setting still bills credits');
  await m.unmount();
});

test('a Codex chat in Auto drops the API chip while main holds a ChatGPT login for Auto chats beside the key', async () => {
  f.fx.status = { codex: { state: 'apikey' } };
  store.set({ harnessOf: { x: 'codex' }, chatConfig: { x: { autoRoute: 'global' } }, accounts: { accounts: [], planMain: 's1' } });
  const m = await mount(createElement(ModelPicker, { threadId: 'x' }));
  assert.ok(!$('.api-chip'));
  // no ChatGPT login to hold (or the preference off): the key pays, and the chip says so
  store.set((s: any) => ({ accounts: { ...s.accounts, planMain: null } }));
  await flush();
  assert.equal($('.api-chip')?.textContent, 'API');
  store.set((s: any) => ({ accounts: { ...s.accounts, planMain: 's1' }, prefs: { ...s.prefs, autoPreferSubscription: false } }));
  await flush();
  assert.equal($('.api-chip')?.textContent, 'API');
  await m.unmount();
  assert.equal(codexRunsOnPlan({}, null), false);
});

test('which billing an Auto chat on Claude Code shows: a signed-in claude.ai login, not the user’s own provider', () => {
  const pool = { accounts: [{ loggedIn: true, authMethod: 'claude.ai' }] };
  assert.equal(autoRunsOnPlan({}, 'apiKey', pool), true);
  assert.equal(autoRunsOnPlan(null, 'subscription', pool), true, 'a Console login in use, a claude.ai one signed in');
  assert.equal(autoRunsOnPlan({ autoPreferSubscription: false }, 'apiKey', pool), false);
  assert.equal(autoRunsOnPlan({}, null, pool), false, 'the key setting not read yet');
  assert.equal(autoRunsOnPlan({}, 'routed', pool), false);
  assert.equal(autoRunsOnPlan({}, 'apiKey', { accounts: [{ loggedIn: true, authMethod: 'console' }, { loggedIn: false }] }), false);
  assert.equal(autoRunsOnPlan({}, 'apiKey', { accounts: [{ loggedIn: true }] }), true, 'a login with no method read is a claude.ai one');
  assert.equal(autoRunsOnPlan({}, 'apiKey', null), false);
});

test('the Auto row and button label', () => {
  assert.deepEqual(autoModelRow(), { id: '@auto', label: 'Auto model', efforts: [], defaultEffort: null, fast: false, more: false });
  assert.equal(autoButtonLabel(null), 'Auto');
  assert.equal(autoButtonLabel({ mode: 'harness', model: 'gpt-5.5-mini', at: 1 }), 'Auto · GPT-5.5 Mini');
  assert.equal(autoButtonLabel({ mode: 'harness', model: 'g4', modelLabel: 'Gemini 4 Neon', at: 1 }), 'Auto · Gemini 4 Neon');
  assert.equal(autoButtonLabel({ mode: 'harness', model: 'old', at: 1 }, [{ id: 'old', label: 'Old' } as any]), 'Auto · Old');
  void fx;
});

test('the newest valid saved turn route counts only on the harness it ran on', () => {
  assert.equal(latestSavedDecision(undefined, 'claude'), null);
  assert.equal(latestSavedDecision({}, 'claude'), null);
  const older = { mode: 'harness', model: 'a', modelLabel: 'Old', at: 1, harness: 'claude' } as any;
  const newer = { mode: 'harness', model: 'b', modelLabel: 'Haiku 5.5', effort: 'medium', at: 5, harness: 'claude' } as any;
  assert.equal(latestSavedDecision({ t1: older, t2: newer }, 'claude'), newer);
  assert.equal(latestSavedDecision({ t2: newer, t1: older }, 'claude'), newer);
  assert.equal(autoButtonLabel(latestSavedDecision({ t1: older, t2: newer }, 'claude')), 'Auto · Haiku 5.5');
  const fallback = { mode: 'harness', fallback: true, at: 9, harness: 'claude' } as any;
  assert.equal(autoButtonLabel(latestSavedDecision({ t1: newer, t2: fallback }, 'claude')), 'Auto');
  // the user switched harness since: the newest route names no model here, not an older one or another harness's
  const codex = { mode: 'global', model: 'gpt', at: 7, harness: 'codex' } as any;
  assert.equal(latestSavedDecision({ t1: newer, t2: codex }, 'claude'), null);
  assert.equal(latestSavedDecision({ t1: newer, t2: codex }, 'codex'), codex);
  // entries turnAutoRouteOf would refuse are skipped, as is one with no usable time
  const junk = {
    a: null,
    b: { ...newer, at: 20, harness: 3 },
    c: { ...newer, at: 21, mode: 'off' },
    d: { ...newer, at: Number.NaN },
    e: { ...newer, at: '30' },
  } as any;
  assert.equal(latestSavedDecision({ ...junk, t1: older }, 'claude'), older);
});

test('a reopened chat with no live decision names the saved route, and a live decision wins', async () => {
  const saved = { mode: 'harness', model: 'saved-only', modelLabel: 'Saved', effort: 'medium', at: 5, harness: 'codex' };
  store.set({
    harnessOf: { c: 'codex' },
    chatConfig: { c: { autoRoute: 'harness' } },
    sessions: { c: { ...EMPTY_SESSION } },
    chatAutoRoutes: { c: { t1: saved } },
  });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  assert.equal(label(), 'Auto · Saved');
  assert.equal(effortShown(), 'Medium');
  store.set({ sessions: { c: { ...EMPTY_SESSION, autoRoute: { mode: 'harness', model: 'new', effort: 'high', at: 9 } } } });
  await flush();
  assert.equal(label(), 'Auto · New');
  store.set({ sessions: { c: { ...EMPTY_SESSION } }, chatAutoRoutes: { c: { t1: { ...saved, harness: 'claude' } } } });
  await flush();
  assert.equal(label(), 'Auto', 'a route that ran on another harness names no model here');
  await m.unmount();
  store.set({ chatAutoRoutes: {} });
});
