// The model picker's keys (src/components/ui/useEffortKeys.ts, harnessPicker/useModelPickerKeys.ts): open the picker, open its
// effort view, raise and lower the level; only the picker of the composer the key came from answers. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { render } from './support/shell-panels-kit.ts';
import { useEffortKeys } from '../src/components/ui/useEffortKeys.ts';
import { pickerEffortKeys, useModelPickerKeys } from '../src/components/harnessPicker/useModelPickerKeys.ts';

const log: string[] = [];
type Props = { levels: string[]; current: string | null; beyond?: boolean; main?: boolean };
function Effort({ levels, current, beyond, main = true }: Props) {
  return h(
    'div',
    { 'data-composer-chat': 'c', 'data-composer-main': String(main) },
    h('button', {
      ref: (el: HTMLElement | null) => el && (el.id = 'anchor'),
    }),
    h(Keys, { levels, current, beyond }),
  );
}
function Keys({ levels, current, beyond }: Omit<Props, 'main'>) {
  const anchor = document.getElementById('anchor');
  useEffortKeys({ anchor, open: () => log.push('open'), levels, current, beyond, pick: (e) => log.push(`pick ${e}`) });
  return null;
}
const fire = (name: string, detail?: unknown, target: EventTarget = window) =>
  act(async () => void target.dispatchEvent(new CustomEvent(name, { detail, bubbles: true })));

test('the effort keys open the effort view and step the level, only where the model has levels', async () => {
  log.length = 0;
  const levels = ['low', 'medium', 'high'];
  const r = await render(h(Effort, { levels, current: 'medium' }));
  await r.rerender(h(Effort, { levels, current: 'medium' }));
  await fire('open-effort-picker');
  await fire('step-effort', { delta: 1 });
  await fire('step-effort', { delta: -1 });
  assert.deepEqual(log, ['open', 'pick high', 'pick low']);
  log.length = 0;
  await r.rerender(h(Effort, { levels, current: 'high' }));
  await fire('step-effort', { delta: 1 });
  assert.deepEqual(log, [], 'already at the top');
  await r.rerender(h(Effort, { levels: [], current: null }));
  await fire('open-effort-picker');
  await fire('step-effort', { delta: 1 });
  assert.deepEqual(log, [], 'no levels: nothing to open or step');
  await r.rerender(h(Effort, { levels, current: 'ultra', beyond: true }));
  await fire('step-effort', { delta: -1 });
  assert.deepEqual(log, ['pick high']);
  await r.unmount();
  log.length = 0;
  await fire('open-effort-picker');
  assert.deepEqual(log, [], 'gone with the picker');
});

test('a key for another composer, or one not the main composer’s from the window, is not this picker’s', async () => {
  log.length = 0;
  const levels = ['low', 'high'];
  const r = await render(h(Effort, { levels, current: 'low', main: false }));
  await r.rerender(h(Effort, { levels, current: 'low', main: false }));
  await fire('open-effort-picker');
  await fire('step-effort', { delta: 1 });
  assert.deepEqual(log, [], 'the window addresses the main composer');
  const outside = document.createElement('div');
  document.body.append(outside);
  await fire('step-effort', { delta: 1 }, outside);
  assert.deepEqual(log, []);
  await fire('open-effort-picker', undefined, document.getElementById('anchor')!);
  assert.deepEqual(log, ['open'], 'the composer the key came from');
  await r.unmount();
  outside.remove();
});

test('the model picker opens on its key, on the harness list when asked, and its effort keys close that list first', async () => {
  log.length = 0;
  let anchor: HTMLElement | null = null;
  const part = (name: string) => ({
    get anchor() {
      return anchor;
    },
    setOpen: (open: boolean) => log.push(`${name} ${open}`),
    close: () => log.push(`${name} closed`),
  });
  const a = part('picker');
  const l1 = part('list');
  function Picker() {
    useModelPickerKeys(a, l1, { levels: ['low', 'high'], current: 'low', pick: (e) => log.push(`pick ${e}`) });
    return h(
      'div',
      { 'data-composer-chat': 'c', 'data-composer-main': 'true' },
      h('button', { ref: (el: HTMLElement | null) => (anchor = el) }),
    );
  }
  const r = await render(h(Picker));
  await r.rerender(h(Picker));
  await fire('open-model-picker');
  await fire('open-model-picker', { harness: true });
  await fire('open-effort-picker');
  await fire('step-effort', { delta: 1 });
  assert.deepEqual(log, ['picker true', 'picker true', 'list true', 'list closed', 'picker true', 'pick high']);
  log.length = 0;
  const elsewhere = document.createElement('div');
  document.body.append(elsewhere);
  await fire('open-model-picker', undefined, elsewhere);
  assert.deepEqual(log, [], 'another composer');
  await r.unmount();
  elsewhere.remove();
});

test('the picker steps a basic harness through its own levels, a model through its bar, and nothing in Auto', () => {
  const picked: string[] = [];
  const bar = { levels: ['low', 'high'], onEffort: (e: string) => picked.push(`bar ${e}`) };
  const basic = { efforts: ['none', 'deep'], effort: 'none', setEffort: (e: string) => picked.push(`basic ${e}`) };
  const keys = (o: Record<string, unknown>) =>
    pickerEffortKeys({ auto: false, basic: null, bar, effort: undefined, defaultEffort: undefined, ultra: 'ultra', ...o } as never);
  // a model's bar: the chat's pick, else the model's own, else none; Ultra is beyond the levels
  assert.deepEqual(keys({ effort: 'low' }).levels, ['low', 'high']);
  assert.equal(keys({ effort: 'low', defaultEffort: 'high' }).current, 'low');
  assert.equal(keys({ defaultEffort: 'high' }).current, 'high');
  assert.equal(keys({}).current, null);
  assert.equal(keys({ effort: null }).current, null);
  assert.equal(keys({ effort: 'ultra' }).beyond, true);
  assert.equal(keys({ effort: 'high' }).beyond, false);
  keys({}).pick('high');
  // a basic harness
  const b = keys({ basic, effort: 'ultra' });
  assert.deepEqual([b.levels, b.current, b.beyond], [['none', 'deep'], 'none', false]);
  b.pick('deep');
  // Auto
  assert.deepEqual(keys({ auto: true }).levels, []);
  assert.deepEqual(keys({ auto: true, basic }).levels, []);
  assert.deepEqual(picked, ['bar high', 'basic deep']);
});
