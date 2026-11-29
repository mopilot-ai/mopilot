// The Codex/Claude picker's basic harness rows (BasicHarnessRows.tsx): a chevron and flyout like the first-tier rows, its
// account and models there, a pointer click picking it on the model it remembers, and picks for new chats and chats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stubSlice } from './support/stubs.ts';

let storeRef: any;
stubSlice('src/store/projects.ts', {
  setChatConfig: (id: string, patch: any) =>
    storeRef.set((s: any) => ({ chatConfig: { ...s.chatConfig, [id]: { ...s.chatConfig?.[id], ...patch } } })),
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
  events,
  createElement,
  ModelPicker,
  openHarnesses,
  row,
  item,
  last,
  EMPTY_SESSION,
  sessionOf,
} = f;
storeRef = store;
const { OWN_DEFAULT, switchConfigOf } = await import('../src/components/harnessPicker/BasicHarnessRows.tsx');

const MODELS = Array.from({ length: 4 }, (_, i) => ({ value: `p/m${i}`, name: `Model ${i}` }));
const CATALOG = {
  modes: null,
  configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'p/m1', options: MODELS },
    { id: 'think', name: 'Think', category: 'thought_level', type: 'boolean', currentValue: true },
  ],
};
const BASICS = [
  { id: 'opencode', state: 'admitted', catalog: CATALOG },
  { id: 'kimi', state: 'admitted' },
  { id: 'goose', state: 'blocked' },
];
const flyout = (label: string) => $(`.popover-layer [role=menu][aria-label="${label}"]`);
const radio = (label: string) =>
  $$('.popover-layer [role=menuitemradio]').find((x) => x.querySelector('.menu-title')?.textContent === label)!;
/** a pointer's click (a keyboard's has no detail) */
const tap = (el: Element) => mouse(el, 'click', { detail: 1 });
const defaults = () => store.get().prefs.basicDefaults;

test('a basic harness row is drawn like Codex and Claude Code: chevron, Limited badge, the model it starts on, no separate group', async () => {
  store.set({ basicHarnesses: BASICS });
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  const oc = row('Opencode');
  assert.equal(oc.getAttribute('aria-haspopup'), 'menu');
  assert.ok(oc.querySelector('.menu-chevron'));
  assert.equal(oc.querySelector('.hp-title')!.textContent, 'Opencode');
  assert.equal(oc.querySelector('.hp-badge.basic')!.textContent, 'Limited');
  // MoPilot can't see its usage: the line names the model it starts on, else that it starts on its own
  assert.equal(oc.querySelector('[data-account="acp:opencode"]')!.textContent, 'Model 1');
  assert.equal(row('Kimi').querySelector('[data-account="acp:kimi"]')!.textContent, OWN_DEFAULT);
  // only admitted ones are listed, right after the first-tier rows
  assert.ok(!$$('.hp-row').some((r) => r.textContent!.includes('Goose')));
  assert.ok(!row('Claude Code').nextElementSibling!.classList.contains('menu-sep'));
  assert.equal(row('Claude Code').nextElementSibling, oc);
  await m.unmount();
});

test('hovering a basic row swaps the open flyout for its own: its account, Auto and its models, the one it starts on checked', async () => {
  store.set({ basicHarnesses: BASICS });
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  assert.ok(flyout('Codex'));
  await mouse(row('Opencode'), 'mousemove');
  assert.ok(!flyout('Codex'), 'the first-tier flyout no longer stands beside another row');
  const fly = flyout('Opencode')!;
  assert.deepEqual(
    [...fly.querySelectorAll('.hp-head')].map((x) => x.textContent),
    ['Account', 'Models'],
  );
  assert.equal(fly.querySelector('[data-account="acp:opencode"] .acct-email')!.textContent, 'Managed by Opencode');
  assert.equal(fly.querySelector('[data-account="acp:opencode"] .acct-status')!.textContent, 'Signs in and bills on its own · Ready');
  assert.ok(row('Opencode').className.includes('open'));
  assert.deepEqual(
    [...fly.querySelectorAll('[role=menuitemradio] .menu-title')].map((x) => x.textContent),
    ['Auto', 'Model 0', 'Model 1', 'Model 2', 'Model 3'],
  );
  assert.equal(radio('Model 1').getAttribute('aria-checked'), 'true');
  assert.equal(radio('Auto').getAttribute('aria-checked'), 'false');
  assert.match(fly.textContent!, /New Opencode chats start with the model picked/);
  // and back to a first-tier row
  await mouse(row('Claude Code'), 'mousemove');
  assert.ok(flyout('Claude Code'));
  assert.ok(!flyout('Opencode'));
  await m.unmount();
});

test('new chat: a model picked in the flyout is the one it starts on; a pointer click on the row keeps the remembered one', async () => {
  store.set((s: any) => ({ basicHarnesses: BASICS, prefs: { ...s.prefs, autoRouteNewChats: 'harness' } }));
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Opencode'), 'mousemove');
  await click(radio('Model 3'));
  await flush();
  assert.deepEqual(defaults(), { opencode: { config: { model: 'p/m3' } } });
  assert.deepEqual(last('pick'), ['pick', 'acp:opencode']);
  // a model picked by hand ends Auto
  assert.equal(store.get().prefs.autoRouteNewChats, null);
  assert.ok(!$('.hp-harnesses'), 'the picker closes');
  events.length = 0;
  await openHarnesses();
  await tap(row('Kimi'));
  assert.deepEqual(last('pick'), ['pick', 'acp:kimi']);
  assert.deepEqual(defaults(), { opencode: { config: { model: 'p/m3' } } }, 'no default changed');
  assert.ok(!$('.hp-harnesses'));
  await m.unmount();
});

test('the keyboard opens a basic row’s flyout, with focus, instead of picking it; Auto there turns Auto on for the new chat', async () => {
  store.set((s: any) => ({ basicHarnesses: BASICS, prefs: { ...s.prefs, autoRouteNewChats: null } }));
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  events.length = 0;
  // a click without detail is the keyboard's (Enter, ArrowRight)
  await click(row('Opencode'));
  assert.ok(!events.some((e) => e[0] === 'pick'));
  assert.ok(flyout('Opencode'));
  await click(radio('Auto'));
  assert.deepEqual(last('pick'), ['pick', 'acp:opencode']);
  assert.equal(store.get().prefs.autoRouteNewChats, 'harness');
  assert.equal(defaults(), undefined);
  await m.unmount();
});

test('a harness that lists no models offers itself on its own default: Use it, Switch to it, or Stay on it', async () => {
  store.set({ basicHarnesses: BASICS });
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Kimi'), 'mousemove');
  assert.ok(!flyout('Kimi')!.querySelector('[role=menuitemradio]'));
  assert.equal(item(`Use Kimi${OWN_DEFAULT}`).getAttribute('role'), 'menuitem');
  await click(item(`Use Kimi${OWN_DEFAULT}`));
  assert.deepEqual(last('pick'), ['pick', 'acp:kimi']);
  // in a chat on another harness it is a switch, confirmed first
  await m.render(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  await mouse(row('Kimi'), 'mousemove');
  await click(item(`Switch to Kimi${OWN_DEFAULT}`));
  assert.equal($('#bs-confirm').textContent, 'switch to acp:kimi');
  await click($('#bs-confirm'));
  assert.equal(sessionOf('c').pendingSwitch.harness, 'acp:kimi');
  assert.equal(defaults(), undefined);
  await m.unmount();
  // the chat on it, waiting on a switch away: staying cancels that switch
  store.set({
    basicOf: { k: 'kimi' },
    sessions: { k: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', model: 'old', modelLabel: 'Old', mode: 'auto' } } },
  });
  const n = await mount(createElement(ModelPicker, { threadId: 'k' }));
  await openHarnesses();
  await mouse(row('Kimi'), 'mousemove');
  await click(item(`Stay on Kimi${OWN_DEFAULT}`));
  assert.equal(sessionOf('k').pendingSwitch, null);
  assert.ok(!$('#bs-confirm'));
  await n.unmount();
});

test('in a chat on another harness: its models are listed, the one picked goes with the confirmed switch, and the default is left alone', async () => {
  store.set({ basicHarnesses: BASICS, harnessOf: { c: 'codex' }, chatConfig: { c: { autoRoute: 'harness' } } });
  const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
  await openHarnesses();
  // the line names the model a switch starts on, as for a new chat
  assert.equal(row('Opencode').querySelector('[data-account="acp:opencode"]')!.textContent, 'Model 1');
  assert.equal(row('Opencode').getAttribute('data-harness'), 'opencode');
  await mouse(row('Opencode'), 'mousemove');
  const fly = flyout('Opencode')!;
  assert.match(fly.textContent!, /Managed by Opencode/);
  // its models as Codex and Claude Code list theirs, without Auto, and none is this chat's choice yet
  assert.deepEqual(
    [...fly.querySelectorAll('[role=menuitemradio] .menu-title')].map((x) => x.textContent),
    ['Model 0', 'Model 1', 'Model 2', 'Model 3'],
  );
  assert.ok([...fly.querySelectorAll('[role=menuitemradio]')].every((x) => x.getAttribute('aria-checked') === 'false'));
  assert.match(fly.textContent!, /Switches this chat to Opencode on the model picked/);
  await click(radio('Model 3'));
  assert.equal($('#bs-confirm').textContent, 'switch to acp:opencode');
  await click($('#bs-cancel'));
  assert.equal(sessionOf('c').pendingSwitch, null);
  await openHarnesses();
  await mouse(row('Opencode'), 'mousemove');
  await click(radio('Model 3'));
  await click($('#bs-confirm'));
  await flush();
  const ps = sessionOf('c').pendingSwitch;
  assert.equal(ps.harness, 'acp:opencode');
  assert.deepEqual(ps.config, { model: 'p/m3' });
  assert.equal(ps.modelLabel, 'Model 3', 'the switch chip names the model');
  assert.ok(!events.some((e) => e[0] === 'acpConfig'), 'nothing is sent to a session the chat is not on yet');
  assert.equal(defaults(), undefined, 'the default new chats start with is left alone');
  assert.equal(store.get().chatConfig.c.autoRoute, null, 'a model picked by hand ends Auto');
  // a pointer click on the row is the switch on the model it would start on: no model goes with it, and Auto stays
  store.set((s: any) => ({
    sessions: { ...s.sessions, c: { ...sessionOf('c'), pendingSwitch: null } },
    chatConfig: { c: { autoRoute: 'harness' } },
  }));
  await flush();
  await openHarnesses();
  await tap(row('Opencode'));
  assert.equal($('#bs-confirm').textContent, 'switch to acp:opencode');
  await click($('#bs-confirm'));
  await flush();
  assert.equal(sessionOf('c').pendingSwitch.harness, 'acp:opencode');
  assert.equal(sessionOf('c').pendingSwitch.config, undefined);
  assert.equal(store.get().chatConfig.c.autoRoute, 'harness');
  await m.unmount();
});

test('the chat on the harness, waiting on a switch away: its models are its own, a pick applies to it and cancels the switch', async () => {
  const live = CATALOG.configOptions.map((o) => (o.id === 'model' ? { ...o, currentValue: 'p/m2' } : o));
  store.set({
    basicHarnesses: BASICS,
    basicOf: { o: 'opencode' },
    chatConfig: { o: { autoRoute: 'harness' } },
    sessions: {
      o: {
        ...EMPTY_SESSION,
        acp: { configOptions: live },
        pendingSwitch: { harness: 'claude', model: 'old', modelLabel: 'Old', mode: 'auto' },
      },
    },
  });
  const m = await mount(createElement(ModelPicker, { threadId: 'o' }));
  await openHarnesses();
  assert.equal(row('Opencode').querySelector('[data-account="acp:opencode"]')!.textContent, 'Model 2');
  await mouse(row('Opencode'), 'mousemove');
  // in Auto the agent's value is a turn's pick: Auto is the checked row
  assert.equal(radio('Auto').getAttribute('aria-checked'), 'true');
  assert.equal(radio('Model 2').getAttribute('aria-checked'), 'false');
  assert.match(flyout('Opencode')!.textContent!, /Applies from the next message/);
  await click(radio('Model 0'));
  await flush();
  assert.deepEqual(last('acpConfig'), ['acpConfig', 'o', 'model', 'p/m0']);
  assert.equal(sessionOf('o').pendingSwitch, null);
  assert.equal(store.get().chatConfig.o.autoRoute, null);
  // Auto there turns it back on for the chat and cancels a switch away
  store.set((s: any) => ({
    sessions: {
      ...s.sessions,
      o: { ...sessionOf('o'), pendingSwitch: { harness: 'claude', model: 'old', modelLabel: 'Old', mode: 'auto' } },
    },
  }));
  await flush();
  await openHarnesses();
  await mouse(row('Opencode'), 'mousemove');
  await click(radio('Auto'));
  assert.equal(sessionOf('o').pendingSwitch, null);
  assert.equal(store.get().chatConfig.o.autoRoute, 'harness');
  assert.ok(!events.some((e) => e[0] === 'pick'));
  await m.unmount();
});

test('a basic flyout: ArrowLeft goes back to the harness list, its own name on its account, and it closes when its harness leaves', async () => {
  store.set({ basicHarnesses: [{ ...BASICS[0], label: 'OpenCode CLI' }, BASICS[1]] });
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await click(row('Opencode'));
  await flush();
  assert.equal(document.activeElement, flyout('Opencode'), 'opened from the keyboard: the flyout takes focus');
  assert.equal(flyout('Opencode')!.querySelector('.acct-email')!.textContent, 'Managed by OpenCode CLI');
  await f.fire(
    document.activeElement!,
    new (window as any).KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
  );
  await flush();
  assert.ok(!flyout('Opencode'));
  assert.ok($('.hp-harnesses'), 'the harness list stays');
  await mouse(row('Kimi'), 'mousemove');
  assert.ok(flyout('Kimi'));
  store.set({ basicHarnesses: [BASICS[0], { ...BASICS[1], state: 'blocked' }] });
  await flush();
  assert.ok(!flyout('Kimi'));
  assert.ok(!$$('.hp-row').some((r) => r.textContent!.includes('Kimi')));
  // admitted again while the list is open: its row is back, its flyout stays closed until it is opened again
  store.set({ basicHarnesses: BASICS });
  await flush();
  assert.ok(row('Kimi'));
  assert.ok(!flyout('Kimi'));
  assert.ok(!row('Kimi').className.includes('open'));
  await m.unmount();
});

test("MoMo's chat on a basic harness: its models without Auto, which MoMo's brain doesn't take", async () => {
  store.set({
    basicHarnesses: BASICS,
    basicOf: { o: 'opencode' },
    momoModels: { o: { harness: 'acp:opencode' } },
    sessions: { o: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', model: 'old', modelLabel: 'Old', mode: 'auto' } } },
  });
  const m = await mount(createElement(ModelPicker, { threadId: 'o' }));
  await openHarnesses();
  await mouse(row('Opencode'), 'mousemove');
  assert.deepEqual(
    [...flyout('Opencode')!.querySelectorAll('[role=menuitemradio] .menu-title')].map((x) => x.textContent),
    ['Model 0', 'Model 1', 'Model 2', 'Model 3'],
  );
  store.set({ momoModels: {} });
  await m.unmount();
});

test('a model picked for a switch is named as its harness lists it, else by its value', () => {
  const sel: any = { options: CATALOG.configOptions };
  assert.deepEqual(switchConfigOf({ sel, configId: 'model', value: 'p/m2' }), { values: { model: 'p/m2' }, label: 'Model 2' });
  assert.deepEqual(switchConfigOf({ sel, configId: 'model', value: 'p/new' }), { values: { model: 'p/new' }, label: 'p/new' });
  assert.deepEqual(switchConfigOf({ sel: { options: [] } as any, configId: 'model', value: 'p/m2' }), {
    values: { model: 'p/m2' },
    label: 'p/m2',
  });
});
