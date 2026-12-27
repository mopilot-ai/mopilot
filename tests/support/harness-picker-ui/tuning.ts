// Harness picker tuning UI cases using shared DOM, harness mocks, and picker state.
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
  defined,
  events,
  store,
  fx,
  createElement,
  ModelPicker,
  openPicker,
  last,
  key,
} from './fixture.ts';

export function registerTuning() {
  test('effort: slider by pointer and arrow keys, clamped to the model', async () => {
    fx.sel = { ...fx.sel, efforts: ['low', 'medium', 'high'], effort: 'medium' };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    const track = $('.effort-track');
    // Auto is the first stop, before the levels
    assert.equal(track.getAttribute('aria-valuenow'), '2');
    // the thumb names the level in effect
    assert.equal($('.effort-thumb').textContent, 'Medium');
    assert.equal(track.getAttribute('aria-valuetext'), 'Medium');
    // the pointer is measured against the levels' room, inside the track
    ($('.effort-levels') as any).getBoundingClientRect = () => ({ left: 0, width: 228, top: 0, height: 10, right: 228, bottom: 10 });
    const captured: number[] = [];
    (track as any).setPointerCapture = (id: number) => captured.push(id);
    await fire(track, new (window as any).PointerEvent('pointerdown', { bubbles: true, clientX: 214, pointerId: 3 }));
    assert.deepEqual(last('selection'), ['selection', 'codex', { effort: 'high' }, null]);
    assert.deepEqual(captured, [3]);
    // a pointer only passing picks nothing: it names the level under it
    await fire(track, new (window as any).PointerEvent('pointermove', { bubbles: true, clientX: 14, buttons: 0 }));
    assert.deepEqual(defined(last('selection'))[2], { effort: 'high' });
    assert.equal($('.effort-ghost').textContent, 'Low');
    // dragged past the levels' start, it reaches Auto (no level: the model's default)
    await fire(track, new (window as any).PointerEvent('pointermove', { bubbles: true, clientX: -500, buttons: 1 }));
    assert.deepEqual(defined(last('selection'))[2], { effort: null });
    const pop = $('.effort-pop');
    await fire(pop, new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.deepEqual(defined(last('selection'))[2], { effort: 'high' });
    await fire(pop, new (window as any).KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.deepEqual(defined(last('selection'))[2], { effort: 'low' });
    await fire(pop, new (window as any).KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    assert.equal(events.filter((e) => e[0] === 'selection').length, 4);
    // an effort the model doesn't list is no level of it: no thumb on any; a track without capture still works
    fx.sel = { ...fx.sel, effort: 'ultra' };
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.equal($('.effort-track').getAttribute('aria-valuenow'), null);
    assert.equal($('.effort-track').getAttribute('aria-valuetext'), 'Not set');
    assert.equal($('.effort-thumb'), null);
    assert.equal($$('.effort-zone').length, 1);
    assert.ok(!$('.effort-zone.lead').classList.contains('on'), 'Auto is offered, not in effect');
    delete (track as any).setPointerCapture;
    (window as any).HTMLElement.prototype.setPointerCapture = undefined;
    await fire($('.effort-track'), new (window as any).PointerEvent('pointerdown', { bubbles: true, clientX: 114 }));
    assert.deepEqual(defined(last('selection'))[2], { effort: 'medium' });
    await m.unmount();
  });

  test('effort: none to choose shows only the head; keys change nothing', async () => {
    fx.sel = { ...fx.sel, efforts: [], effort: null };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    assert.equal(document.querySelector('.effort-name'), null);
    assert.equal(document.querySelector('.effort-track'), null);
    assert.equal(document.querySelector('.hp-no-effort'), null);
    assert.match($('.effort-head .effort-model-text').textContent!, /Codex · Old$/);
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(last('selection'), undefined);
    // a single level is a bar of one: its thumb names it; right has nowhere to go, left is Auto
    fx.sel = { ...fx.sel, model: null, efforts: ['high'], effort: 'high' };
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.equal(document.querySelector('.effort-name'), null);
    assert.equal($('.effort-thumb').textContent, 'High');
    assert.equal($$('.effort-dot').length, 1);
    assert.equal(document.querySelector('.hp-no-effort'), null);
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(last('selection'), undefined);
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.deepEqual(defined(last('selection'))[2], { effort: null });
    await m.unmount();
  });

  test('Fast: toggles fast mode or the first tier, explains itself, and is off where unavailable', async () => {
    fx.fastNote = 'billed 2x';
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    const fast = () => $('[aria-label="Toggle fast mode"]');
    // the toggle's empty twin on the other side keeps the model line centred
    assert.equal($('.effort-head').children.length, 3);
    assert.equal($('.effort-head > span.effort-icon-btn')?.getAttribute('aria-hidden'), 'true');
    await click(fast());
    assert.deepEqual(last('selection'), ['selection', 'codex', { fast: true }, null]);
    await mouse(fast().parentElement!, 'mouseover');
    await flush(460, 1);
    assert.equal($('.tooltip').textContent, 'Enable fast mode · billed 2x');
    await mouse(fast().parentElement!, 'mouseout');
    fx.sel = { ...fx.sel, fast: true, tiers: [{ id: 'priority', name: 'Priority' }], tier: 'priority' };
    fx.fastNote = null;
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.match(fast().className, /on/);
    await click(fast());
    assert.deepEqual(defined(last('selection'))[2], { tier: null });
    await mouse(fast().parentElement!, 'mouseover');
    await flush(460, 1);
    assert.equal($('.tooltip').textContent, 'Disable fast mode');
    await mouse(fast().parentElement!, 'mouseout');
    fx.sel = { ...fx.sel, fast: false };
    await m.render(createElement(ModelPicker, { threadId: null }));
    await click(fast());
    assert.deepEqual(defined(last('selection'))[2], { tier: 'priority' });
    fx.sel = { ...fx.sel, fastUnavailable: 'Not on this plan' };
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.equal((fast() as HTMLButtonElement).disabled, true);
    await mouse(fast().parentElement!, 'mouseover');
    await flush(460, 1);
    assert.equal($('.tooltip').textContent, 'Not on this plan');
    await mouse(fast().parentElement!, 'mouseout');
    // an account or harness that can't have Fast has no toggle, and no slot for one: the model line has the whole head
    fx.sel = { ...fx.sel, fastUnavailable: 'Fast mode is billed to extra usage, which is turned off for this account', fastHidden: true };
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.equal(fast(), null);
    assert.equal($('.effort-head').children.length, 1);
    assert.equal($('.effort-head .effort-icon-btn'), null);
    await m.unmount();
    fx.sel = { ...fx.sel, fastHidden: false };
    // a harness with its own Fast wording
    store.set({ newHarness: 'claude' });
    fx.sel = { ...fx.sel, fastUnavailable: null };
    const m2 = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    await mouse(fast().parentElement!, 'mouseover');
    await flush(460, 1);
    assert.equal($('.tooltip').textContent, 'Claude fast tip');
    await m2.unmount();
  });

  test('tiers: several are listed as a speed choice', async () => {
    fx.sel = {
      ...fx.sel,
      tiers: [
        { id: 'flex', name: 'Flex', description: 'Cheaper' },
        { id: 'priority', name: 'Priority' },
      ],
      tier: 'flex',
    };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    const radios = $$('.hp-tiers [role=radio]');
    assert.deepEqual(
      radios.map((r) => [r.textContent, r.getAttribute('aria-checked')]),
      [
        ['StandardDefault speed and rate', 'false'],
        ['FlexCheaper', 'true'],
        ['Priority', 'false'],
      ],
    );
    await click(radios[0]);
    assert.deepEqual(defined(last('selection'))[2], { tier: null });
    await click(radios[2]);
    assert.deepEqual(defined(last('selection'))[2], { tier: 'priority' });
    fx.sel = { ...fx.sel, fastUnavailable: 'no' };
    await m.render(createElement(ModelPicker, { threadId: null }));
    assert.ok(!$('.hp-tiers'));
    await m.unmount();
  });

  test("a route the harness's own config sets: the pill's mark and the header's provider, unless MoPilot chose the provider", async () => {
    fx.routes = {
      codex: {
        harness: 'codex',
        kind: 'external',
        router: { id: 'magpie', label: 'magpie' },
        label: 'magpie',
        endpoint: 'http://127.0.0.1:3425',
        reasons: ['router'],
        file: null,
        stale: { running: 0, idle: 0 },
        effects: [],
      },
    };
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('.route-mark')!.textContent, '⇄ magpie');
    assert.match($('.route-mark')!.getAttribute('title')!, /^Requests from Codex go through magpie at 127\.0\.0\.1:3425/);
    await openPicker();
    assert.equal($('.effort-model-text').textContent, ' Codex · magpie · Old');
    await m.unmount();
    // a provider MoPilot chose for the chat is the route: no mark, and the header names it
    fx.provider = { label: 'OpenRouter', firstParty: false };
    const n = await mount(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('.route-mark'), null);
    await openPicker();
    assert.equal($('.effort-model-text').textContent, ' Codex · OpenRouter · Old');
    await n.unmount();
    fx.routes = {};
  });

  test('no reset to default: the head has the Fast toggle and the model line; Automatic is the way back, where it is offered', async () => {
    fx.provider = { label: 'OpenRouter' };
    fx.sel = { ...fx.sel, effort: 'low', fast: true };
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    await openPicker();
    assert.equal($('.effort-model-text').textContent, ' Codex · OpenRouter · Old');
    assert.equal($('[aria-label="Reset to default"]'), null);
    // the head's only buttons: Fast, and the model line that leads to the harness list
    assert.deepEqual(
      $$('.effort-head button').map((b) => b.getAttribute('aria-label')),
      ['Toggle fast mode', 'Select harness and model'],
    );
    // Automatic (null): main runs the model's own default and keeps following it (codexParams.cjs modelSettings)
    await key($('.effort-pop'), 'Home');
    assert.deepEqual(last('selection'), ['selection', 'codex', { effort: null }, 'c']);
    // a model the list doesn't know has no reset either
    fx.sel = { ...fx.sel, model: null };
    await m.render(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('[aria-label="Reset to default"]'), null);
    // opening the panel picks nothing
    assert.equal($('.hp-scope'), null);
    assert.equal(last('makeDefault'), undefined);
    assert.deepEqual(defined(events.find((e) => e[0] === 'caps')).slice(1), ['c', { kind: 'codex', model: 'old' }]);
    // MoMo's brain names the level: no Automatic stop, and no reset to go back to
    store.set({ momoModels: { c: 'brain' } });
    await m.render(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('.effort-zone.lead'), null);
    assert.equal($('[aria-label="Reset to default"]'), null);
    await m.unmount();
  });

  test('Automatic effort: the bar rests on Auto and marks the level it follows; a level pins it, Auto again follows the default', async () => {
    fx.sel = { ...fx.sel, effort: 'high', effortAutomatic: true };
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    await openPicker();
    assert.equal($('[role=slider]').getAttribute('aria-valuetext'), 'Automatic · High');
    assert.equal($('.effort-zone.lead.on').textContent, 'Auto');
    assert.equal($$('.effort-dot.resolved').length, 1);
    // from Auto, the right arrow pins the first level
    await key($('.effort-pop'), 'ArrowRight');
    assert.equal(defined(last('selection'))[2].effort, 'low');
    fx.sel = { ...fx.sel, effortAutomatic: false };
    await m.render(createElement(ModelPicker, { threadId: 'c' }));
    assert.ok(!$('.effort-zone.lead').classList.contains('on'));
    assert.equal($$('.effort-dot.resolved').length, 0);
    assert.equal($('[role=slider]').getAttribute('aria-valuetext'), 'High');
    // and Auto again, the effort follows the model's default
    await key($('.effort-pop'), 'Home');
    assert.deepEqual(last('selection'), ['selection', 'codex', { effort: null }, 'c']);
    // MoMo's brain names its effort: no Automatic stop
    store.set({ momoModels: { c: 'brain' } });
    await m.render(createElement(ModelPicker, { threadId: 'c' }));
    assert.equal($('.effort-zone.lead'), null);
    await m.unmount();
    const n = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    assert.equal($('[aria-label="Reset to default"]'), null);
    await n.unmount();
  });
}
