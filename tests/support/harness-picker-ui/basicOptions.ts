// Harness picker cases for a basic harness's own options before and inside a chat: the catalog on new-chat defaults,
// long value lists, the mode left to the permission slot, and choices that set the default or are refused.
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
  item,
  mouse,
  openHarnesses,
  row,
} from './fixture.ts';

const MODELS = Array.from({ length: 12 }, (_, i) => ({ value: `p/m${i}`, name: `Model ${i}` }));
const CATALOG = {
  modes: null,
  configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'p/m0', options: MODELS },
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
    {
      id: 'mode',
      name: 'Session Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: [{ value: 'build', name: 'build' }],
    },
  ],
};
const configEvents = () => events.filter((e) => e[0] === 'acpConfig');
const radio = (label: string) =>
  $$('.popover-layer [role=menuitemradio]').find((x) => x.querySelector('.menu-title')?.textContent === label)!;

export function registerBasicOptions() {
  test('basic harness, switch settling: the effort slider takes no choice the message has already left behind', async () => {
    const defaults = { opencode: { config: { effort: 'low' } } };
    store.set((s: any) => ({
      basicOf: { c: 'kimi' },
      basicHarnesses: [
        { id: 'opencode', state: 'admitted', catalog: CATALOG },
        { id: 'kimi', state: 'admitted' },
      ],
      prefs: { ...s.prefs, basicDefaults: defaults },
      sessions: { c: { ...EMPTY_SESSION, pendingSwitch: null, switching: { harness: 'acp:opencode', modelLabel: 'Model 0' } } },
    }));
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    try {
      await click($('[aria-label="Select model"]'));
      await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flush();
      // nor Automatic, which would otherwise land on the default or a session not yet open
      assert.equal($('.effort-zone.lead')!.textContent, 'Auto');
      await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await flush();
      assert.equal(configEvents().length, 0, 'no session of the target to set yet');
      assert.deepEqual(store.get().prefs.basicDefaults, defaults, 'and not the default new chats start with');
      assert.equal(store.get().sessions.c.pendingSwitch, null, 'nor a switch the message already took');
    } finally {
      store.set({ sessions: {} });
      await m.unmount();
    }
  });

  test('provider-qualified model labels stay compact while full identity and wire values remain available', async () => {
    const full = 'OpenCode/Claude Haiku 5.5';
    const options = [{ value: 'opaque/provider/model-id', name: full }];
    store.set({
      newBasic: 'opencode',
      basicHarnesses: [
        {
          id: 'opencode',
          state: 'admitted',
          catalog: {
            configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: options[0].value, options }],
          },
        },
      ],
    });
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    const btn = $('[aria-label="Select model"]');
    assert.equal(btn.querySelector('.model-name')!.textContent, 'Claude Haiku 5.5');
    assert.equal(btn.getAttribute('title'), `Opencode · ${full}`);
    assert.ok(!btn.querySelector('.hp-badge'));
    await openHarnesses();
    // the menu names the model alone (the harness's own prefix dropped); the tooltip keeps the full name
    assert.equal(item(full), undefined);
    assert.ok(item('Claude Haiku 5.5'));
    await click(item('Claude Haiku 5.5'));
    await flush();
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { model: options[0].value } } });
    await m.unmount();
  });

  test('opencode-go models stay distinct from base opencode models on the trigger button and in the flyout', async () => {
    const options = [
      { value: 'opencode/deepseek-v4.1-flash', name: 'opencode/DeepSeek V4.1 Flash 1017' },
      { value: 'opencode-go/deepseek-v4.1-flash', name: 'opencode-go/DeepSeek V4.1 Flash 1017' },
    ];
    store.set({
      newBasic: 'opencode',
      basicHarnesses: [
        {
          id: 'opencode',
          state: 'admitted',
          catalog: {
            configOptions: [
              { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'opencode-go/deepseek-v4.1-flash', options },
            ],
          },
        },
      ],
    });
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    const btn = $('[aria-label="Select model"]');
    assert.equal(btn.querySelector('.model-name')!.textContent, 'DeepSeek V4.1 Flash 1017 · Go');
    assert.equal(btn.getAttribute('title'), 'Opencode · opencode-go/DeepSeek V4.1 Flash 1017');
    await openHarnesses();
    assert.deepEqual(
      $$('.acp-model-group').map((e) => e.textContent),
      ['Opencode Go', 'Opencode'],
    );
    const goRow = $$('.popover-layer [role=menuitemradio]').find((r) => r.querySelector('.model-tag')?.textContent === 'Go')!;
    assert.equal(goRow.getAttribute('aria-checked'), 'true');
    await m.unmount();
  });

  test('basic harness, new chat: its catalog on the defaults chosen for new chats, and a choice sets that default', async () => {
    store.set((s: any) => ({
      newBasic: 'opencode',
      basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
      // a default it no longer offers falls back to its own value
      prefs: { ...s.prefs, basicDefaults: { opencode: { config: { model: 'p/m3', effort: 'gone' } } } },
    }));
    // Chromium's scrollIntoView can answer with a promise: the list must not hand it to React as a cleanup
    const scrolled: string[] = [];
    const proto = (window as any).Element.prototype;
    const was = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent!);
      return Promise.resolve();
    };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    const btn = $('[aria-label="Select model"]');
    assert.equal(btn.querySelector('.model-name')!.textContent, 'Model 3');
    // the effort is the slider's, as Claude's and Codex's; the mode is in the permission slot, not here
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Low');
    await click(btn);
    assert.equal($('.effort-thumb').textContent, 'Low');
    // its first level, after Auto
    assert.equal($('.effort-track').getAttribute('aria-valuenow'), '1');
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush();
    assert.equal(configEvents().length, 0);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { model: 'p/m3', effort: 'high' } } });
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'High');
    await openHarnesses();
    // the current value is brought into view in the long list
    assert.ok(scrolled.length > 0 && scrolled.every((t) => t === 'Model 3'));
    // a long list scrolls on its own
    assert.equal($$('.acp-values').length, 1);
    // the model's values, after Auto and Automatic
    assert.equal($$('.acp-values .menu-item').length, 14);
    assert.match($$('.acp-values .menu-item')[0].textContent!, /^Auto model/);
    assert.match($$('.acp-values .menu-item')[1].textContent!, /^Automatic/);
    assert.match(document.body.textContent!, /New Opencode chats start with the model picked/);
    proto.scrollIntoView = was;
    await m.unmount();
  });

  test('basic harness, in a chat: a choice applies to the chat and becomes the default; one it refuses changes neither', async () => {
    store.set((s: any) => ({
      basicOf: { c: 'opencode' },
      basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
      sessions: { c: { ...EMPTY_SESSION, acp: { configOptions: CATALOG.configOptions } } },
      prefs: { ...s.prefs, basicDefaults: {} },
    }));
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    await openHarnesses();
    await click(item('Model 5'));
    await flush();
    assert.deepEqual(configEvents().at(-1), ['acpConfig', 'c', 'model', 'p/m5']);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { model: 'p/m5' } } });
    fx.acpRefuses = true;
    await openHarnesses();
    await click(item('Model 7'));
    await flush();
    assert.deepEqual(configEvents().at(-1), ['acpConfig', 'c', 'model', 'p/m7']);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { model: 'p/m5' } } });
    await m.unmount();
  });

  test('basic harness Automatic: the model and thought level leave the value to the harness, marked, until a pick pins it', async () => {
    store.set((s: any) => ({
      newBasic: 'kimi',
      basicHarnesses: [{ id: 'kimi', state: 'admitted', catalog: CATALOG }],
      prefs: { ...s.prefs, basicDefaults: { kimi: { config: { model: 'p/m3', effort: 'high' } } } },
    }));
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    const btn = $('[aria-label="Select model"]');
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'High');
    // the effort's Automatic is the bar's first stop, as on Codex and Claude Code
    await click(btn);
    const automaticEffort = () => $('.effort-zone.lead')!;
    assert.ok(!automaticEffort().classList.contains('on'));
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await flush();
    assert.equal(configEvents().length, 0);
    assert.deepEqual(store.get().prefs.basicDefaults, { kimi: { config: { model: 'p/m3', effort: null } } });
    assert.ok(automaticEffort().classList.contains('on'));
    // the bar names the level the harness's own choice gives it while the effort is Automatic
    assert.equal($('[role=slider]').getAttribute('aria-valuetext'), 'Automatic · Low');
    // the model's Automatic is in its flyout; its row says what it runs now, and no value row is checked
    await openHarnesses();
    await mouse(row('Kimi'), 'mousemove');
    assert.equal(radio('Automatic').getAttribute('aria-checked'), 'false');
    await click(radio('Automatic'));
    await flush();
    assert.equal(configEvents().length, 0);
    assert.deepEqual(store.get().prefs.basicDefaults, { kimi: { config: { model: null, effort: null } } });
    assert.equal(btn.querySelector('.model-name')!.textContent, 'Model 0');
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Automatic');
    assert.equal(btn.getAttribute('title'), 'Kimi · Model 0 · Automatic');
    await openHarnesses();
    await mouse(row('Kimi'), 'mousemove');
    assert.equal(radio('Automatic').getAttribute('aria-checked'), 'true');
    assert.match(radio('Automatic').textContent!, /now Model 0/);
    assert.equal(item('Model 0').getAttribute('aria-checked'), 'false');
    // picking a value pins the model again
    await click(item('Model 5'));
    await flush();
    assert.deepEqual(store.get().prefs.basicDefaults, { kimi: { config: { model: 'p/m5', effort: null } } });
    // the effort stays Automatic, so the trigger names the level the harness's own choice gives it
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'Low');
    await m.unmount();
    // a value the harness reports that it does not list: the row names no current value
    store.set((s: any) => ({
      basicHarnesses: [
        {
          id: 'kimi',
          state: 'admitted',
          catalog: { modes: null, configOptions: [{ ...CATALOG.configOptions[0], currentValue: 'p/unlisted' }] },
        },
      ],
      prefs: { ...s.prefs, basicDefaults: { kimi: { config: { model: null } } } },
    }));
    const n = await mount(createElement(ModelPicker, { threadId: null }));
    await openHarnesses();
    await mouse(row('Kimi'), 'mousemove');
    assert.equal(radio('Automatic').querySelector('.menu-desc')!.textContent, "The harness's own choice");
    await n.unmount();
  });

  test('basic harness Automatic in a chat: shown from its session, a level pins it, a refused pick keeps the default', async () => {
    store.set((s: any) => ({
      basicOf: { c: 'opencode' },
      basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: CATALOG }],
      sessions: { c: { ...EMPTY_SESSION, acp: { configOptions: CATALOG.configOptions, automatic: ['effort'] } } },
      prefs: { ...s.prefs, basicDefaults: {} },
    }));
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    // the session says the effort is Automatic: the slider says so, and names the model's own level
    await click($('[aria-label="Select model"]'));
    assert.ok($('.effort-zone.lead.on'));
    assert.equal($('[role=slider]').getAttribute('aria-valuetext'), 'Automatic · Low');
    // a level picked on the slider pins it: from Auto, the right arrow lands on the first level, End on the last
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush();
    assert.deepEqual(configEvents().at(-1), ['acpConfig', 'c', 'effort', 'low']);
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await flush();
    assert.deepEqual(configEvents().at(-1), ['acpConfig', 'c', 'effort', 'high']);
    // a model pick the harness refuses changes neither the chat nor the default
    await openHarnesses();
    await mouse(row('Opencode'), 'mousemove');
    assert.equal(radio('Model 0').getAttribute('aria-checked'), 'true');
    fx.acpRefuses = true;
    await click(radio('Model 2'));
    await flush();
    assert.deepEqual(configEvents().at(-1), ['acpConfig', 'c', 'model', 'p/m2']);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { effort: 'high' } } });
    await m.unmount();
  });

  test('basic harness that offers no options: the harness list, and no effort levels to choose', async () => {
    store.set({ newBasic: 'goose', basicHarnesses: [{ id: 'goose', state: 'admitted', catalog: null }] });
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await click($('[aria-label="Select model"]'));
    assert.ok(!$('.acp-config'));
    assert.ok(!$('.effort-track'));
    await openHarnesses();
    assert.ok($('.hp-row'));
    await m.unmount();
  });

  test('basic harness first view: the Claude head on one truncating line, then the divider and the account row', async () => {
    const view = async (h: Record<string, unknown>, catalog: unknown = CATALOG) => {
      store.set({
        newBasic: 'opencode',
        basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog, ...h }],
      });
      const m = await mount(createElement(ModelPicker, { threadId: null }));
      await click($('[aria-label="Select model"]'));
      return m;
    };
    // email and plan: initials avatar, the email, the plan beside it, ›; the head's model line is one truncating line
    let m = await view({
      email: 'dana@x.co',
      plan: 'Opencode Starter Quota',
      authMethods: [{}],
    });
    assert.ok($('.effort-title > .effort-model-text'));
    assert.equal($('.effort-model-text').getAttribute('title'), 'Opencode · Model 0');
    assert.equal($('.effort-name'), null);
    assert.ok($('.effort-pop .menu-sep + .hp-account'));
    assert.equal($('.hp-account .profile-avatar').textContent, 'DA');
    assert.equal($('.hp-account-name').textContent, 'dana@x.co');
    assert.equal($('.hp-account-note').textContent, 'Opencode Starter');
    assert.ok($('.hp-account .hp-account-chevron'));
    assert.ok(!$('.effort-pop').textContent!.includes('Signed in'));
    // the row opens the harness list, as Claude's does
    await click($('.hp-account'));
    assert.ok($('.hp-row'));
    await m.unmount();
    // plan only: the harness's icon as its avatar, the plan as its name
    m = await view({ plan: 'Opencode Starter Quota', authMethods: [{}] });
    assert.equal($('.hp-account-name').textContent, 'Opencode Starter');
    assert.ok(!$('.hp-account-note'));
    assert.ok($('.hp-account svg, .hp-account img'));
    assert.ok(!$('.hp-account .profile-avatar'));
    await m.unmount();
    // nothing known of the account: no row and no divider
    m = await view({});
    assert.ok(!$('.hp-account'));
    assert.ok(!$('.effort-pop .menu-sep'));
    await m.unmount();
  });

  test('basic harness first view: a model without effort levels shows only the head', async () => {
    const noEffort = { modes: null, configOptions: [CATALOG.configOptions[0]] };
    store.set({
      newBasic: 'opencode',
      basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog: noEffort }],
    });
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await click($('[aria-label="Select model"]'));
    // the head is the model line alone: no Fast slot, no level's name
    assert.equal($('.effort-head').children.length, 1);
    assert.match($('.effort-head .effort-model-text').textContent!, /Opencode · Model 0$/);
    assert.ok(!$('.effort-name'));
    assert.ok(!$('.effort-track'));
    assert.ok(!$('.hp-no-effort'));
    assert.ok(!$('.effort-pop').textContent!.includes('no effort levels'));
    await m.unmount();
  });
}
