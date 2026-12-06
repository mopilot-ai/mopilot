// The formula renderer from props alone: the engine is asked for only when a formula mounts (once for formulas sharing a loader), the TeX stays as text whenever nothing is typeset, a formula the engine cannot parse keeps its source, and the source is never run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, deferred, flush, act, mount, theme, consoleErrors } from './support/phone/render-engine-kit.ts';

const katexPath = '../mobile/src/ui/render/Katex';
const contractPath = '../mobile/src/ui/render/contract';
const { Katex } = await import(katexPath);
const { RENDER_STRINGS } = await import(contractPath);

const TEX = 'x^2 + \\frac{1}{2}';
const formula = (props: object = {}) => createElement(Katex, { tex: TEX, display: true, theme, strings: RENDER_STRINGS, ...props });
const wrapper = (host: Element) => host.querySelector('[aria-label^="Formula"]');
const present = (typeset: string) => createElement('i', { 'data-typeset': typeset });
const typeset = (host: Element) => host.querySelector('[data-typeset]')?.getAttribute('data-typeset');
const sourceShown = (host: Element, tex = TEX) =>
  [...host.querySelectorAll('[data-selectable="true"], span')].some((e) => e.textContent === tex);

test('with no engine in the app, a display formula is its TeX in a code block and an inline one is a line of text', async () => {
  const display = await mount(formula());
  assert.equal(sourceShown(display.host), true);
  assert.ok(display.host.querySelector('[aria-label^="latex code block"]'), 'a code block');
  assert.equal(wrapper(display.host)!.getAttribute('aria-label'), `Formula. ${TEX}`);
  const inline = await mount(formula({ display: false }));
  assert.equal(inline.host.querySelector('[aria-label^="latex code block"]'), null);
  assert.equal(inline.host.textContent, TEX);
  assert.equal(wrapper(inline.host)!.getAttribute('aria-label'), `Formula. ${TEX}`);
});

test('the loader is not called until a formula mounts, and is called once for formulas that share it', async () => {
  const wait = deferred<any>();
  let calls = 0;
  const load = () => (calls++, wait.promise);
  const element = formula({ load });
  assert.equal(calls, 0);
  const first = await mount(element);
  const second = await mount(formula({ load, display: false, tex: 'a+b' }));
  assert.equal(calls, 1);
  assert.equal(sourceShown(first.host), true, 'the source shows while the engine loads');
  assert.equal(sourceShown(second.host, 'a+b'), true);
  await act(async () => wait.resolve((tex: string) => `<span>${tex}</span>`));
  await flush();
  assert.equal(calls, 1);
  // typeset, but with no presenter the source stays
  assert.equal(sourceShown(first.host), true);
});

test('a typeset result replaces the source through present, for a display and an inline formula', async () => {
  const calls: unknown[][] = [];
  const load = async () => (tex: string, display: boolean) => (calls.push([tex, display]), `<m>${tex}</m>`);
  const display = await mount(formula({ load, present }));
  assert.equal(typeset(display.host), `<m>${TEX}</m>`);
  assert.equal(sourceShown(display.host), false);
  assert.equal(wrapper(display.host)!.getAttribute('aria-label'), `Formula. ${TEX}`);
  const inline = await mount(formula({ load, present, display: false }));
  assert.equal(typeset(inline.host), `<m>${TEX}</m>`);
  assert.deepEqual(calls, [
    [TEX, true],
    [TEX, false],
  ]);
  await display.render(formula({ load, present, tex: 'y' }));
  assert.equal(typeset(display.host), '<m>y</m>', 'a new formula is typeset again');
  const nothing = await mount(formula({ load, present: () => null }));
  assert.equal(sourceShown(nothing.host), true, 'a presenter with nothing to show leaves the source');
});

test('a formula the engine returns null for, or throws on, keeps its source, with no failure line', async () => {
  for (const engine of [
    () => null,
    () => {
      throw new Error('ParseError');
    },
  ]) {
    const { host } = await mount(formula({ load: async () => engine, present }));
    assert.equal(typeset(host), undefined);
    assert.equal(sourceShown(host), true);
    assert.equal(host.textContent!.includes(RENDER_STRINGS.diagramFailed), false);
  }
});

test('a loader that answers null, throws or rejects keeps the source; a loader that threw is asked again by the next formula', async () => {
  for (const load of [
    async () => null,
    async () => {
      throw new Error('chunk failed');
    },
    () => {
      throw new Error('sync');
    },
  ]) {
    const { host } = await mount(formula({ load, present }));
    assert.equal(sourceShown(host), true);
  }
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) throw new Error('first try fails');
    return (tex: string) => `<m>${tex}</m>`;
  };
  const one = await mount(formula({ load: flaky, present }));
  assert.equal(typeset(one.host), undefined);
  const two = await mount(formula({ load: flaky, present }));
  assert.equal(calls, 2);
  assert.equal(typeset(two.host), `<m>${TEX}</m>`);
});

test('a formula that unmounts before its loader answers never updates state', async () => {
  const errors = await consoleErrors(async () => {
    for (const settle of [(w: any) => w.resolve(() => '<m/>'), (w: any) => w.resolve(null), (w: any) => w.reject(new Error('late'))]) {
      const wait = deferred<any>();
      const m = await mount(formula({ load: () => wait.promise }));
      await m.unmount();
      await act(async () => settle(wait));
      await flush();
    }
  });
  assert.deepEqual(errors, []);
});

test('TeX with markup or script in it stays text and runs nothing, even when the engine hands back markup', async () => {
  const hostile = '<script>globalThis.__ran = true</script> \\text{<img src=x onerror=alert(1)>}';
  const { host } = await mount(formula({ tex: hostile }));
  assert.equal(sourceShown(host, hostile), true);
  const inline = await mount(formula({ tex: hostile, display: false }));
  assert.equal(inline.host.textContent, hostile);
  const typeset = await mount(formula({ tex: hostile, load: async () => () => hostile }));
  assert.equal(typeset.host.querySelector('script, img'), null);
  assert.equal((globalThis as any).__ran, undefined);
});
