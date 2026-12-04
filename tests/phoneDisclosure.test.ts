// The disclosure that opens by height and the fade at the top of the list (R16, #4642): content measured once, one shared value, no cut; Reduce Motion lands at once.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const base = '../mobile/src/ui/transcript';
const { Disclosure } = await import(`${base}/Disclosure`);
const { EdgeFade, FADE_BANDS } = await import(`${base}/EdgeFade`);
// a variable path keeps React Native's own types (setTimeout as a number) out of the root program
const dsPath = '../mobile/src/ui/ds';
const { dur } = await import(dsPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  delete (globalThis as any).__phoneReduceMotion;
  (globalThis as any).__phoneTimings = [];
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return { host, show: (next: any) => act(async () => root.render(next)) };
}
const style = (el: Element) => JSON.parse((el as HTMLElement).dataset.style!);
const timings = () => (globalThis as any).__phoneTimings as { to: number; config: any }[];
const measure = (height: number) => act(async () => (globalThis as any).__phoneOnLayout({ nativeEvent: { layout: { height } } }));
const body = createElement('i', null, 'steps');

test('closed it holds nothing and is hidden from assistive tech; opened it is built once and measured', async () => {
  const closed = await mount(createElement(Disclosure, { open: false }, body));
  const outer = closed.host.firstElementChild!;
  assert.equal(outer.children.length, 0);
  assert.equal(outer.getAttribute('importantforaccessibility'), 'no-hide-descendants');
  assert.deepEqual([style(outer).height, style(outer).opacity], [0, 0]);
  await closed.show(createElement(Disclosure, { open: true }, body));
  assert.match(outer.textContent!, /steps/);
  assert.equal(outer.getAttribute('importantforaccessibility'), 'auto');
  assert.deepEqual(
    timings().map((t) => [t.to, t.config.duration]),
    [[1, dur.base]],
    'one timed move on the token',
  );
});

test('the height follows the measure: the first lands at once, a later one eases, and closing eases back', async () => {
  const v = await mount(createElement(Disclosure, { open: true }, body));
  assert.equal(timings().length, 0, 'a block that mounts open is at rest, not a move');
  await measure(80);
  await v.show(createElement(Disclosure, { open: true }, body));
  assert.equal(style(v.host.firstElementChild!).height, 80);
  assert.equal(timings().length, 0, 'the first measure is not animated');
  await measure(120);
  assert.deepEqual(
    timings().map((t) => t.to),
    [120],
    'a step that joined while open eases the height',
  );
  await v.show(createElement(Disclosure, { open: false }, body));
  assert.deepEqual(
    timings().map((t) => t.to),
    [120, 0],
  );
  assert.match(v.host.firstElementChild!.textContent!, /steps/, 'closed, the built content stays and only the height goes');
});

test('under Reduce Motion every change lands at once', async () => {
  (globalThis as any).__phoneReduceMotion = true;
  const v = await mount(createElement(Disclosure, { open: false }, body));
  await v.show(createElement(Disclosure, { open: true }, body));
  await measure(40);
  await measure(60);
  await v.show(createElement(Disclosure, { open: false }, body));
  assert.equal(timings().length, 0);
});

test('the fade at the top of the list is one band per step, strongest at the edge, and takes no touches', async () => {
  const v = await mount(createElement(EdgeFade));
  const root = v.host.firstElementChild!;
  assert.equal(root.children.length, FADE_BANDS.length);
  const opacities = [...root.children].map((c) => style(c).opacity);
  assert.deepEqual(opacities, [...FADE_BANDS]);
  assert.equal(
    opacities.every((o, i) => i === 0 || o < opacities[i - 1]),
    true,
  );
});
