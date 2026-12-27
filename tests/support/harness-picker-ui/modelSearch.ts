// Harness picker cases for the model search: This Mac's agents searched together, a star, a number key and a pick that keeps the picker's own flow.
import {
  test,
  assert,
  $,
  $$,
  click,
  fire,
  flush,
  mount,
  events,
  fx,
  store,
  createElement,
  ModelPicker,
  models,
  openHarnesses,
  openPicker,
  last,
} from './fixture.ts';
import { installNative } from '../../../src/lib/native.ts';
import { fakeNative } from '../ports/native.ts';
import { waitFor } from '../waitFor.ts';

const typeInto = async (text: string) => {
  const el = $('input[aria-label="Search models"]') as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
  set.call(el, text);
  await fire(el, new (window as any).Event('input', { bubbles: true }));
  await flush();
};

export function registerModelSearch() {
  test('the harness list has a search over every agent; a number key picks the first row, a star pins it', async () => {
    fx.models = { codex: models, claude: models };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openHarnesses();
    await waitFor(() => document.activeElement === $('input[aria-label="Search models"]'), 'the field to take the focus');
    await typeInto('new');
    const names = $$('.mp-model .menu-title').map((e) => e.textContent);
    assert.ok(names.length >= 1 && names.every((n) => n === 'New'));
    assert.equal($('.hp-row[data-harness]'), null, 'the harness rows give way to the results');
    const star = $('.mp-star') as HTMLElement;
    star.click();
    await flush();
    assert.equal(star.getAttribute('aria-pressed'), 'true');
    await typeInto('');
    assert.equal($('.hp-head + .mp-model') !== null || $$('.hp-head').some((e) => e.textContent === 'Favorites'), true);
    await typeInto('new');
    const before = events.length;
    await fire(document, new (window as any).KeyboardEvent('keydown', { key: '1', metaKey: true, bubbles: true, cancelable: true }));
    await flush();
    assert.ok(events.length > before, 'the pick went through the picker, as a click on the row does');
    assert.equal(last('selection')?.[2]?.model, 'new');
    await m.unmount();
  });

  test('a pick from the results in a chat on another agent asks first, by click and by number; its own agent picks at once', async () => {
    const m = await mount(createElement(ModelPicker, { threadId: 'c' }));
    await openHarnesses();
    await typeInto('new');
    const [own, other] = $$('.mp-model [role=menuitemradio]');
    assert.match(other.textContent!, /Claude Code/);
    await click(other);
    assert.equal($('#ss-confirm').textContent, 'switch to claude', 'the same sheet as a pick from the harness flyout');
    assert.equal(last('selection'), undefined);
    await click($('#ss-cancel'));
    assert.ok(!$('#ss-confirm'));
    // the number reaches the same sheet
    await openHarnesses();
    await typeInto('new');
    await fire(
      document,
      new (window as any).KeyboardEvent('keydown', { key: '2', metaKey: true, ctrlKey: false, bubbles: true, cancelable: true }),
    );
    await fire(
      document,
      new (window as any).KeyboardEvent('keydown', { key: '2', metaKey: false, ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await flush();
    assert.equal($('#ss-confirm').textContent, 'switch to claude');
    await click($('#ss-cancel'));
    // the chat's own agent is no switch
    await openHarnesses();
    await typeInto('new');
    await click($$('.mp-model [role=menuitemradio]')[0]);
    assert.ok(!$('#ss-confirm'));
    assert.ok(last('selection'));
    assert.ok(own);
    await m.unmount();
  });

  test('an agent still checking, or one that failed, says so under the results, and "No models found" waits for them', async () => {
    fx.status = { claude: { state: 'detecting' }, codex: { state: 'error' } };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openHarnesses();
    await typeInto('zzzz');
    const lines = $$('.mp-note').map((e) => e.textContent);
    assert.deepEqual(lines, ["Couldn't load Codex models", 'Loading Claude Code models']);
    assert.equal($('.menu-empty'), null);
    // both answered: nothing found is said
    fx.status = {};
    await m.render(createElement(ModelPicker, { threadId: null }));
    await typeInto('zzzy');
    assert.equal($('.menu-empty').textContent, 'No models found');
    // an agent that starts with its first chat and lists nothing yet says that
    fx.status = { claude: { state: 'ready', idle: true } };
    fx.models = { codex: models, claude: [] };
    await m.render(createElement(ModelPicker, { threadId: null }));
    await typeInto('zzzx');
    assert.deepEqual(
      $$('.mp-note').map((e) => e.textContent),
      ['Claude Code starts with your first chat'],
    );
    await m.unmount();
  });

  test('typing on the first view opens the list with the text in the field; keys with a modifier, an input method and arrows stay as they are', async () => {
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openPicker();
    const press = (key: string, init: Record<string, unknown> = {}) =>
      fire($('.effort-pop'), new (window as any).KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    await press('ArrowRight');
    await press('n', { ctrlKey: true });
    await press('n', { isComposing: true });
    await press('Process', { keyCode: 229 });
    assert.ok(!$('input[aria-label="Search models"]'), 'none of these opens the list');
    await press('n');
    const field = $('input[aria-label="Search models"]') as HTMLInputElement;
    assert.equal(field.value, 'n');
    // it takes the focus on a next frame, once the list can have it
    await waitFor(() => document.activeElement === field, 'the field to take the focus');
    assert.equal(field.selectionStart, 1, 'the caret is after what was typed');
    assert.deepEqual(
      $$('.mp-model .menu-title').map((e) => e.textContent),
      ['New', 'New'],
    );
    // back to the first view and out again: the next open starts empty
    await click($('.hp-back'));
    await openHarnesses();
    assert.equal(($('input[aria-label="Search models"]') as HTMLInputElement).value, '');
    await m.unmount();
  });

  test("an ACP agent's models are searched with the rest and picked as its own list picks them; a signed-out agent signs in from its row", async () => {
    const MODELS = [
      { value: 'anthropic/claude-sonnet-4', name: 'Anthropic/Sonnet 4' },
      { value: 'openai/gpt-5', name: 'OpenAI/GPT-5' },
      { value: 'local', name: 'Plain model' },
    ];
    const catalog = {
      modes: null,
      configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'openai/gpt-5', options: MODELS }],
    };
    store.set({ basicHarnesses: [{ id: 'opencode', state: 'admitted', catalog, providerConnect: true }] });
    // the harness's own server knows one of its models as free
    const was = installNative(fakeNative({ providers: { catalog: async () => [{ id: 'openai/gpt-5', free: true }] } }) as any);
    fx.status = { claude: { state: 'signin' } };
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openHarnesses();
    await typeInto('sonnet');
    const hit = $$('.mp-model [role=menuitemradio]').find((r) => /Opencode/.test(r.textContent!))!;
    assert.ok(hit, 'the agent name is under the model');
    assert.equal(hit.querySelector('.menu-desc')!.textContent, 'Opencode · Anthropic', 'with the provider its agent groups it under');
    await typeInto('plain');
    assert.equal($('.mp-model .menu-desc').textContent, 'Opencode', 'a model of no provider group names its agent alone');
    await typeInto('sonnet');
    await click($$('.mp-model [role=menuitemradio]').find((r) => /Opencode/.test(r.textContent!))!);
    assert.deepEqual(last('prefs'), ['prefs', { basicDefaults: { opencode: { config: { model: 'anthropic/claude-sonnet-4' } } } }]);
    assert.deepEqual(last('pick'), ['pick', 'acp:opencode']);
    await openHarnesses();
    await typeInto('claude');
    const out = $('[data-harness="claude"]');
    assert.match(out.textContent!, /Signed out/);
    await click(out.querySelector('.hp-mini')!);
    assert.ok(last('signIn:claude'));
    installNative(was);
    await m.unmount();
  });

  test("ArrowRight in an empty field opens the highlighted harness's models; with no highlighted row it does nothing", async () => {
    const m = await mount(createElement(ModelPicker, { threadId: null }));
    await openHarnesses();
    const field = $('input[aria-label="Search models"]');
    const right = () => fire(field, new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    const before = events.length;
    await right();
    assert.equal(events.length, before);
    await fire(field, new (window as any).KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await fire(field, new (window as any).KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await right();
    await flush();
    assert.ok($('.popover-layer [role=menu][aria-label]:not([aria-label="Harness"])'), "a harness's models opened beside the list");
    await m.unmount();
  });
}
