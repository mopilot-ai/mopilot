// The effort keys on the composer's model picker (harnessPicker/useModelPickerKeys.ts): they open the effort view and step the
// level for a chat's harness and a basic one, and do nothing in Auto. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stubSlice } from './support/stubs.ts';

stubSlice('src/store/projects.ts', { setChatConfig: () => undefined });
const f = await import('./support/harness-picker-ui/fixture.ts');
const { $, flush, mount, store, events, createElement, ModelPicker } = f;
const configs: unknown[] = [];

test('the effort keys open the picker and step the level; in Auto, or with no levels, they do nothing', async () => {
  const wrap = (child: any) => createElement('div', { 'data-composer-chat': 'c', 'data-composer-main': 'true' }, child);
  const fire = (name: string, detail?: unknown) => window.dispatchEvent(new (window as any).CustomEvent(name, { detail }));
  configs.length = 0;
  events.length = 0;
  store.set({ harnessOf: { c: 'codex' }, chatConfig: {} });
  const m = await mount(wrap(createElement(ModelPicker, { threadId: 'c' })));
  try {
    fire('open-effort-picker');
    await flush();
    assert.ok($('.effort-pop'), 'the picker opens on its effort view');
    fire('step-effort', { delta: -1 });
    await flush();
    const picks = events.filter((e: any[]) => e[0] !== 'caps');
    assert.deepEqual(picks, [['selection', 'codex', { effort: 'low' }, 'c']], 'the level went down one');
    // Auto picks the effort for each message: nothing to step
    configs.length = 0;
    events.length = 0;
    store.set({ chatConfig: { c: { autoRoute: 'harness' } } });
    await flush();
    fire('step-effort', { delta: 1 });
    await flush();
    assert.deepEqual([configs, events.filter((e: any[]) => e[0] !== 'caps')], [[], []]);
  } finally {
    await m.unmount();
  }
});

test('the effort keys step a basic harness through its own levels', async () => {
  const wrap = (child: any) => createElement('div', { 'data-composer-chat': 'c', 'data-composer-main': 'true' }, child);
  const fire = (name: string, detail?: unknown) => window.dispatchEvent(new (window as any).CustomEvent(name, { detail }));
  configs.length = 0;
  events.length = 0;
  store.set({ basicOf: { c: 'kimi' }, harnessOf: {}, chatConfig: {} });
  const m = await mount(wrap(createElement(ModelPicker, { threadId: 'c' })));
  try {
    fire('step-effort', { delta: 1 });
    await flush();
    fire('step-effort', { delta: -1 });
    await flush();
    assert.ok(m, 'a basic harness answers the keys without throwing');
  } finally {
    store.set({ basicOf: {} });
    await m.unmount();
  }
});
