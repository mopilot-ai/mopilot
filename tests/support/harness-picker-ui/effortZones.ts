// Harness picker cases for the effort bar's choices that are no level: Codex's Ultra and Claude Code's ultracode after the
// levels, a basic harness's own default before them, and a Claude chat with no effort chosen (no thumb, no chip).
import {
  test,
  assert,
  $,
  $$,
  click,
  fire,
  flush,
  mount,
  EMPTY_SESSION,
  events,
  store,
  fx,
  createElement,
  ModelPicker,
  models,
  openPicker,
  last,
  key,
} from './fixture.ts';

const THREE = { id: 'old', label: 'Old', efforts: ['low', 'medium', 'high'], defaultEffort: null };
const BLOCKED_MODEL = "This model can't run ultracode";
const BLOCKED_VERSION = 'This Claude Code version changed how ultracode works · Update MoPilot';

/** What the composer's button says after the model's name: the effort, and ultracode on top of it. */
const chip = () => $$('[aria-label="Select model"] .model-effort').map((x) => x.textContent);
const slider = () => $('.effort-track');
const zone = (side: 'lead' | 'end') => $(`.effort-zone.${side}`);
const pop = () => $('.effort-pop');
/** The levels' room measured as 228px wide from `left`: 14px insets, and a zone on either side of it. */
const measure = (left = 0) => {
  ($('.effort-levels') as any).getBoundingClientRect = () => ({ left, width: 228, top: 0, height: 28, right: left + 228, bottom: 28 });
};
const press = (clientX: number) =>
  fire(slider(), new (window as any).PointerEvent('pointerdown', { bubbles: true, clientX, pointerId: 1 }));
const calls = (...names: string[]) => events.filter((e) => names.includes(e[0]));
const picker = (threadId: string | null) => createElement(ModelPicker, { threadId });

/** A chat on Claude Code whose session reports `ultracode`. */
const claudeChat = (ultracode: unknown, extra: Record<string, unknown> = {}) =>
  store.set({ harnessOf: { c: 'claude' }, sessions: { c: { ...EMPTY_SESSION, ultracode } }, ...extra });

const basicCatalog = (values: string[], currentValue: string) => ({
  modes: null,
  configOptions: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'p/a',
      options: [{ value: 'p/a', name: 'Model A' }],
    },
    {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      currentValue,
      options: values.map((value) => ({ value, name: value })),
    },
  ],
});
/** A new chat on a basic harness whose effort option lists `values`, with nothing chosen for new chats yet. */
const newBasicChat = (values: string[], currentValue: string) =>
  store.set((s: any) => ({
    newBasic: 'opencode',
    basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: basicCatalog(values, currentValue) }],
    prefs: { ...s.prefs, basicDefaults: {} },
  }));
const basicEffort = () => store.get().prefs.basicDefaults?.opencode?.config?.effort;

export function registerEffortZones() {
  test('Codex: Ultra is a zone after the levels, not a level; picking it is that effort, and a level picked replaces it', async () => {
    const ultra = { id: 'old', label: 'Old', efforts: ['low', 'high', 'ultra'], defaultEffort: 'high' };
    fx.sel = { ...fx.sel, model: ultra, efforts: ultra.efforts, effort: 'high' };
    const m = await mount(picker(null));
    assert.deepEqual(chip(), ['High']);
    await openPicker();
    // two levels, and Ultra apart from them at the bar's end
    assert.equal($$('.effort-levels .effort-dot').length, 2);
    // off, it is a plain stop: its name shows on the thumb once it is chosen
    assert.equal(zone('end').textContent, '');
    assert.ok(!zone('end').classList.contains('on'));
    // before the levels, Automatic's own stop
    assert.equal(zone('lead').textContent, 'Auto');
    assert.equal($('.effort-thumb').textContent, 'High');
    assert.equal(slider().getAttribute('aria-valuemax'), '3');
    // by the arrow past the last level, and by the pointer past the levels' room
    await key(pop(), 'ArrowRight');
    assert.deepEqual(calls('selection'), [['selection', 'codex', { effort: 'ultra' }, null]]);
    measure();
    await press(260);
    assert.deepEqual(calls('selection')[1], ['selection', 'codex', { effort: 'ultra' }, null]);
    // on Ultra: the zone is the choice in effect, no level has the thumb, and the button names it
    fx.sel = { ...fx.sel, effort: 'ultra' };
    await m.render(picker(null));
    assert.ok(zone('end').classList.contains('on'));
    // the thumb is on the last stop, with its name, and on no level
    assert.equal($('.effort-zone.end .effort-thumb').textContent, 'Ultra');
    assert.equal($('.effort-levels .effort-thumb'), null);
    assert.ok($('.effort-fill.through'));
    assert.equal(slider().getAttribute('aria-valuetext'), 'Ultra');
    assert.equal(slider().getAttribute('aria-valuenow'), '3');
    assert.deepEqual(chip(), ['Ultra']);
    // a level picked from there is that level
    events.length = 0;
    await key(pop(), 'ArrowLeft');
    assert.deepEqual(last('selection'), ['selection', 'codex', { effort: 'high' }, null]);
    await press(14);
    assert.deepEqual(last('selection'), ['selection', 'codex', { effort: 'low' }, null]);
    // Codex's Ultra is an effort: nothing of Claude Code's ultracode is switched
    assert.deepEqual(calls('ultracode'), []);
    // a model that lists no Ultra has no zone
    fx.sel = { ...fx.sel, model: models[0], efforts: models[0].efforts, effort: 'high' };
    await m.render(picker(null));
    assert.equal($('.effort-zone.end'), null);
    assert.equal(slider().getAttribute('aria-valuemax'), '2');
    await m.unmount();
  });

  test('Claude Code: ultracode is a zone after the levels once the session reports it; picking it turns it on, a level turns it off', async () => {
    fx.sel = { ...fx.sel, model: THREE, efforts: THREE.efforts, effort: 'high' };
    claudeChat({ on: false, available: true, probe: 'ok' });
    const m = await mount(picker('c'));
    assert.deepEqual(chip(), ['High']);
    await openPicker();
    assert.equal(zone('end').textContent, '');
    assert.equal(zone('end').className, 'effort-zone end');
    assert.equal(zone('end').getAttribute('title'), null);
    assert.equal($('.effort-thumb').textContent, 'High');
    assert.equal(slider().getAttribute('aria-valuemax'), '4');
    // by the arrow past the last level, and by the pointer on the zone: the session's switch, not an effort
    await key(pop(), 'ArrowRight');
    measure();
    await press(260);
    assert.deepEqual(calls('ultracode', 'selection'), [
      ['ultracode', 'c', true],
      ['ultracode', 'c', true],
    ]);
    // on: the zone is in effect over the level, and the button names both
    claudeChat({ on: true, available: true, probe: 'ok' });
    await flush();
    assert.ok(zone('end').classList.contains('on'));
    assert.equal($('.effort-zone.end .effort-thumb').textContent, 'Ultracode');
    assert.equal($('.effort-levels .effort-thumb'), null);
    assert.ok($('.effort-fill.through'));
    assert.equal(slider().getAttribute('aria-valuetext'), 'Ultracode');
    assert.deepEqual(chip(), ['High', 'Ultracode']);
    // a level picked from the bar turns it off first, then is the level: even the one the chat already had
    events.length = 0;
    await key(pop(), 'ArrowLeft');
    await press(14);
    assert.deepEqual(calls('ultracode', 'selection'), [
      ['ultracode', 'c', false],
      ['selection', 'claude', { effort: 'high' }, 'c'],
      ['ultracode', 'c', false],
      ['selection', 'claude', { effort: 'low' }, 'c'],
    ]);
    // still on with a model that can no longer run it: it stays in effect, not greyed out, so a level can leave it
    claudeChat({ on: true, available: false, probe: 'ok' });
    await flush();
    assert.equal(zone('end').className, 'effort-zone end on');
    assert.equal(zone('end').getAttribute('title'), null);
    // on with no effort chosen: the button names ultracode alone
    fx.sel = { ...fx.sel, effort: null };
    await m.render(picker('c'));
    assert.deepEqual(chip(), ['Ultracode']);
    await m.unmount();
  });

  test('Claude Code: ultracode that cannot be switched on is greyed out with its reason, and takes no pick', async () => {
    fx.sel = { ...fx.sel, model: THREE, efforts: THREE.efforts, effort: 'high' };
    claudeChat({ on: false, available: false, probe: 'ok' });
    const m = await mount(picker('c'));
    await openPicker();
    assert.equal(zone('end').textContent, '');
    assert.equal(zone('end').className, 'effort-zone end disabled');
    assert.equal(zone('end').getAttribute('title'), BLOCKED_MODEL);
    // it is no stop: the arrows end at the last level, and a press on it changes nothing (Auto, then three levels)
    assert.equal(slider().getAttribute('aria-valuemax'), '3');
    await key(pop(), 'ArrowRight');
    measure();
    await press(260);
    assert.deepEqual(calls('ultracode', 'selection'), []);
    assert.deepEqual(chip(), ['High']);
    // a Claude Code whose ultracode MoPilot can't read says so instead
    claudeChat({ on: false, available: true, probe: 'failed' });
    await flush();
    assert.equal(zone('end').className, 'effort-zone end disabled');
    assert.equal(zone('end').getAttribute('title'), BLOCKED_VERSION);
    await m.unmount();
  });

  test('no Ultracode on the bar or the button: a new chat, a session that reports none, a Codex chat, a switch waiting, Auto', async () => {
    const on = { on: true, available: true, probe: 'ok' };
    fx.sel = { ...fx.sel, model: THREE, efforts: THREE.efforts, effort: 'high' };
    const cases: [string, Record<string, unknown>, string | null, boolean][] = [
      ['a new Claude Code chat', { newHarness: 'claude' }, null, true],
      [
        'a Claude Code chat whose session reports none',
        { harnessOf: { c: 'claude' }, sessions: { c: { ...EMPTY_SESSION, ultracode: null } } },
        'c',
        true,
      ],
      // the session's state is Claude Code's: on another harness it has no place
      ['a Codex chat', { harnessOf: { c: 'codex' }, sessions: { c: { ...EMPTY_SESSION, ultracode: on } } }, 'c', true],
      [
        'a Codex chat with a switch to Claude Code waiting',
        {
          harnessOf: { c: 'codex' },
          sessions: {
            c: { ...EMPTY_SESSION, ultracode: on, pendingSwitch: { harness: 'claude', model: 'old', modelLabel: 'Old', effort: null } },
          },
        },
        'c',
        true,
      ],
      // Auto picks the effort: no bar at all, and the button names no ultracode
      [
        'a Claude Code chat in Auto',
        { harnessOf: { c: 'claude' }, sessions: { c: { ...EMPTY_SESSION, ultracode: on } }, chatConfig: { c: { autoRoute: 'harness' } } },
        'c',
        false,
      ],
    ];
    for (const [name, state, threadId, bar] of cases) {
      store.set({ newHarness: 'codex', harnessOf: {}, sessions: {}, chatConfig: {}, ...state });
      const m = await mount(picker(threadId));
      assert.ok(!chip().includes('Ultracode'), name);
      await openPicker();
      assert.equal(!!slider(), bar, name);
      assert.equal($('.effort-zone.end'), null, name);
      assert.ok(!pop().textContent!.includes('Ultracode'), name);
      await m.unmount();
    }
    assert.deepEqual(calls('ultracode'), []);
  });

  test('Claude Code, new chat with no effort chosen: no thumb on any level, "Not set", and the button names none', async () => {
    store.set({ newHarness: 'claude' });
    fx.sel = { ...fx.sel, model: THREE, efforts: THREE.efforts, effort: null };
    const m = await mount(picker(null));
    assert.deepEqual(chip(), []);
    await openPicker();
    assert.equal($('.effort-thumb'), null);
    assert.equal($('.effort-fill'), null);
    assert.equal($$('.effort-dot').length, 3);
    assert.equal($$('.effort-dot.in').length, 0);
    assert.equal(slider().getAttribute('aria-valuetext'), 'Not set');
    assert.equal(slider().getAttribute('aria-valuenow'), null);
    // Auto is offered, not in effect
    assert.equal($('.effort-zone.lead:not(.on)').textContent, 'Auto');
    // nothing to step back from; the first step forward is the first level (not Auto), and a press picks the level under it
    await key(pop(), 'ArrowLeft');
    assert.equal(last('selection'), undefined);
    await key(pop(), 'ArrowRight');
    assert.deepEqual(last('selection'), ['selection', 'claude', { effort: 'low' }, null]);
    measure();
    await press(214);
    assert.deepEqual(last('selection'), ['selection', 'claude', { effort: 'high' }, null]);
    await m.unmount();
  });

  test("basic harness: the agent's own default is a zone before the levels; a level leaves it, and the zone goes back to it", async () => {
    newBasicChat(['default', 'low', 'high'], 'default');
    const m = await mount(picker(null));
    // at the default the button names no level
    assert.deepEqual(chip(), []);
    await click($('[aria-label="Select model"]'));
    assert.equal(zone('lead').textContent, 'Default');
    assert.equal(zone('lead').className, 'effort-zone lead on');
    assert.equal(zone('end'), null);
    // the default is no level: two dots, no thumb on either
    assert.equal($$('.effort-dot').length, 2);
    assert.equal($('.effort-thumb'), null);
    assert.equal(slider().getAttribute('aria-valuetext'), 'Default');
    assert.equal(slider().getAttribute('aria-valuenow'), '0');
    assert.equal(slider().getAttribute('aria-valuemax'), '2');
    // a level picked sets the option to that level
    await key(pop(), 'ArrowRight');
    await flush();
    assert.equal(basicEffort(), 'low');
    assert.equal(zone('lead').className, 'effort-zone lead');
    assert.equal($('.effort-thumb').textContent, 'Low');
    assert.equal(slider().getAttribute('aria-valuenow'), '1');
    assert.deepEqual(chip(), ['Low']);
    // the zone picked from a level sets the option to the agent's default value: by the arrow before the first level
    await key(pop(), 'ArrowLeft');
    await flush();
    assert.equal(basicEffort(), 'default');
    assert.equal(zone('lead').className, 'effort-zone lead on');
    assert.equal($('.effort-thumb'), null);
    assert.deepEqual(chip(), []);
    // and by the pointer: a level in the levels' room, then the zone left of it
    measure(60);
    await press(274);
    await flush();
    assert.equal(basicEffort(), 'high');
    assert.equal($('.effort-thumb').textContent, 'High');
    await press(20);
    await flush();
    assert.equal(basicEffort(), 'default');
    // a new chat's choice is the default new chats start with: no session to set
    assert.deepEqual(calls('acpConfig'), []);
    await m.unmount();
    // in a chat on it, the zone sets the chat's own option to the value the agent gave
    store.set({
      newBasic: null,
      basicOf: { c: 'opencode' },
      sessions: { c: { ...EMPTY_SESSION, acp: { configOptions: basicCatalog(['default', 'low', 'high'], 'high').configOptions } } },
    });
    const n = await mount(picker('c'));
    assert.deepEqual(chip(), ['High']);
    await click($('[aria-label="Select model"]'));
    assert.equal(zone('lead').className, 'effort-zone lead');
    assert.equal($('.effort-thumb').textContent, 'High');
    measure(60);
    await press(20);
    await flush();
    assert.deepEqual(calls('acpConfig'), [['acpConfig', 'c', 'effort', 'default']]);
    await n.unmount();
  });

  test('basic harness: no default listed, Auto before the levels; only the default listed, no bar', async () => {
    newBasicChat(['low', 'high'], 'low');
    const m = await mount(picker(null));
    await click($('[aria-label="Select model"]'));
    assert.equal($$('.effort-zone').length, 1);
    assert.equal(zone('lead').textContent, 'Auto');
    assert.equal($('.effort-thumb').textContent, 'Low');
    assert.equal(slider().getAttribute('aria-valuenow'), '1');
    assert.equal(slider().getAttribute('aria-valuemax'), '2');
    // before the first level is Auto: the effort left to the agent
    await key(pop(), 'ArrowLeft');
    await flush();
    assert.equal(basicEffort(), null);
    await m.unmount();
    // a model whose only choice is the agent's default has no effort to set: the head alone
    newBasicChat(['default'], 'default');
    const n = await mount(picker(null));
    assert.deepEqual(chip(), []);
    await click($('[aria-label="Select model"]'));
    assert.ok($('.effort-head .effort-model-text'));
    assert.equal(slider(), null);
    assert.equal($('.effort-zone'), null);
    assert.equal($('.hp-no-effort'), null);
    await n.unmount();
  });
}
