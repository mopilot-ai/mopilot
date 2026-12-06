// Harness picker cases for the one picker on every harness: a switch waiting on a basic harness keeps its options and
// names its model, and Auto is the only mark and check, on a basic harness's chat and a Codex one alike.
import {
  test,
  assert,
  $,
  $$,
  click,
  fire,
  flush,
  mount,
  mouse,
  EMPTY_SESSION,
  store,
  sessionOf,
  createElement,
  ModelPicker,
  openHarnesses,
  openPicker,
  row,
  item,
} from './fixture.ts';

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
const BASICS = [{ id: 'opencode', state: 'admitted', catalog: CATALOG }];

export function registerUnified() {
  test('a switch waiting on a basic harness keeps its effort and models, and an effort pick goes to the switch', async () => {
    store.set({
      harnessOf: { c: 'codex' },
      basicHarnesses: BASICS,
      sessions: {
        c: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', model: null, modelLabel: 'Big Pickle', mode: 'auto' } },
      },
    });
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    const btn = $('[aria-label="Select model"]');
    // the model the switch chose, and the target's effort: never an empty button or panel
    assert.equal(btn.querySelector('.model-name')!.textContent, 'Big Pickle');
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Low');
    await openPicker();
    assert.equal($('.effort-thumb').textContent, 'Low');
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(sessionOf('c').pendingSwitch.config.effort, 'high');
    assert.equal(sessionOf('c').pendingSwitch.harness, 'acp:opencode');
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'High');
    assert.equal($('.effort-thumb').textContent, 'High');
    // Automatic on the waiting switch: the switch carries no effort, and the bar names the level it follows meanwhile
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    assert.equal(sessionOf('c').pendingSwitch.config.effort, null);
    assert.equal(sessionOf('c').pendingSwitch.harness, 'acp:opencode');
    assert.ok($('.effort-zone.lead.on'), 'the bar rests on Auto');
    assert.equal($('[role=slider]').getAttribute('aria-valuetext'), 'Automatic · Low');
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Low');
    // the target's models are in its flyout, none checked: nothing is this chat's choice there yet
    await openHarnesses();
    assert.ok(item('Model B'));
    assert.equal(item('Model A').getAttribute('aria-checked'), 'false');
    assert.ok(row('Opencode').querySelector('.menu-check svg'), 'the harness the chat will continue on is the checked one');
    // a level the harness doesn't list is named as the app names it
    store.set({
      sessions: {
        c: {
          ...EMPTY_SESSION,
          pendingSwitch: { harness: 'acp:opencode', model: null, modelLabel: 'Big Pickle', mode: 'auto', config: { effort: 'max' } },
        },
      },
    });
    await flush();
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Max');
    await m.unmount();
  });

  test('a switch waiting on a basic harness whose models are not read yet says it is loading', async () => {
    store.set({
      harnessOf: { c: 'codex' },
      basicHarnesses: [{ id: 'opencode', state: 'admitted' }],
      sessions: { c: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', model: null, modelLabel: '', mode: 'auto' } } },
    });
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('[aria-label="Select model"] .model-name').textContent, 'Opencode');
    await openPicker();
    assert.match($('.effort-pop').textContent!, /Loading models/);
    await m.unmount();
  });

  test('a switch to a basic harness names the model it starts on, or the one picked in its flyout', async () => {
    store.set({ harnessOf: { c: 'codex' }, basicHarnesses: BASICS, sessions: {} });
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    await openHarnesses();
    await mouse(row('Opencode'), 'click', { detail: 1 });
    await click($('#bs-confirm'));
    // the bar above the composer reads "Next message continues on opencode · Model A"
    assert.equal(sessionOf('c').pendingSwitch.modelLabel, 'Model A');
    assert.equal(sessionOf('c').pendingSwitch.config, undefined);
    store.set({ sessions: {} });
    await flush();
    await openHarnesses();
    await mouse(row('Opencode'), 'mousemove');
    await click(item('Model B'));
    await click($('#bs-confirm'));
    assert.equal(sessionOf('c').pendingSwitch.modelLabel, 'Model B');
    assert.deepEqual(sessionOf('c').pendingSwitch.config, { model: 'p/b' });
    await m.unmount();
    store.set({ sessions: {} });
  });

  test('Auto is the one mark and check, on a basic harness and on a first-tier one', async () => {
    for (const [chat, threadId] of [
      [{ basicOf: { c: 'opencode' }, sessions: { c: { ...EMPTY_SESSION, acp: CATALOG } } }, 'c'],
      [{ harnessOf: { c: 'codex' }, basicOf: {} }, 'c'],
    ] as const) {
      store.set({ ...chat, basicHarnesses: BASICS, chatConfig: { c: { autoRoute: 'global' } } });
      const m = await mount(createElement(ModelPicker, { threadId }));
      const btn = $('[aria-label="Select model"]');
      assert.equal(btn.querySelector('.model-name')!.textContent, 'Auto');
      assert.ok(!btn.querySelector('.harness-icon'), 'no harness mark on the button');
      assert.ok(btn.querySelector('svg.lucide'), 'its own mark instead');
      // its effort panel names no harness either, and says Auto picks the harness too
      await openPicker();
      assert.equal($('.effort-title')!.textContent!.trim(), 'All harnesses');
      assert.equal($('.hp-no-effort')!.textContent, 'Auto picks the harness, model and effort for each message');
      await openHarnesses();
      // an account row is checked in its own right: it is not the harness or the model
      assert.equal($$('.menu-check svg').filter((x) => !x.closest('[data-account]')).length, 1);
      assert.equal(
        $$('.menu-item')
          .find((x) => x.querySelector('.menu-title')?.textContent === 'Auto')!
          .getAttribute('aria-checked'),
        'true',
      );
      await m.unmount();
    }
    store.set({ chatConfig: {}, basicOf: {}, harnessOf: {} });
  });
}
