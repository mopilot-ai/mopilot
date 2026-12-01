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
  openHarnesses,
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
    assert.equal($('.effort-name').textContent, 'Low');
    assert.equal($('.effort-track').getAttribute('aria-valuenow'), '0');
    await fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush();
    assert.equal(configEvents().length, 0);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { config: { model: 'p/m3', effort: 'high' } } });
    assert.equal(btn.querySelector('.model-effort')!.textContent, 'High');
    await openHarnesses();
    // the current value is brought into view in the long list
    assert.deepEqual(scrolled, ['Model 3']);
    // a long list scrolls on its own
    assert.equal($$('.acp-values').length, 1);
    // the model's values, after Auto
    assert.equal($$('.acp-values .menu-item').length, 13);
    assert.match($$('.acp-values .menu-item')[0].textContent!, /^Auto/);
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
      plan: 'Antigravity Starter Quota',
      authMethods: [{}],
    });
    assert.ok($('.effort-model > .effort-model-text'));
    assert.ok($('.effort-pop .menu-sep + .hp-account'));
    assert.equal($('.hp-account .profile-avatar').textContent, 'DA');
    assert.equal($('.hp-account-name').textContent, 'dana@x.co');
    assert.equal($('.hp-account-note').textContent, 'Antigravity Starter');
    assert.ok($('.hp-account .hp-account-chevron'));
    assert.ok(!$('.effort-pop').textContent!.includes('Signed in'));
    // the row opens the harness list, as Claude's does
    await click($('.hp-account'));
    assert.ok($('.hp-row'));
    await m.unmount();
    // plan only: the harness's icon as its avatar, the plan as its name
    m = await view({ plan: 'Antigravity Starter Quota', authMethods: [{}] });
    assert.equal($('.hp-account-name').textContent, 'Antigravity Starter');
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
    assert.ok($('.effort-head.bare'));
    assert.ok(!$('.effort-name'));
    assert.ok(!$('.effort-track'));
    assert.ok(!$('.hp-no-effort'));
    assert.ok(!$('.effort-pop').textContent!.includes('no effort levels'));
    await m.unmount();
  });
}
