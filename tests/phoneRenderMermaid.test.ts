// The mermaid renderer from props alone: the engine is asked for only when a diagram mounts (once for blocks sharing a loader), the source stays in a code block whenever nothing is drawn, a failed engine says so, and the source is never run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, deferred, flush, act, mount, theme, consoleErrors } from './support/phone/render-engine-kit.ts';

const mermaidPath = '../mobile/src/ui/render/Mermaid';
const enginesPath = '../mobile/src/ui/render/engines';
const contractPath = '../mobile/src/ui/render/contract';
const { Mermaid } = await import(mermaidPath);
const { loadMermaidEngine, loadKatexEngine, engineOf } = await import(enginesPath);
const { RENDER_STRINGS } = await import(contractPath);

const SOURCE = 'graph TD\n  A[Start] --> B[End]';
const block = (props: object = {}) => createElement(Mermaid, { source: SOURCE, theme, strings: RENDER_STRINGS, ...props });
const wrapper = (host: Element) => host.querySelector('[aria-label^="Diagram"]');
const sourceShown = (host: Element, source = SOURCE) =>
  [...host.querySelectorAll('[data-selectable="true"]')].some((e) => e.textContent === source);
const failedLine = (host: Element) => host.textContent!.includes(RENDER_STRINGS.diagramFailed);

test('the app has no engine yet: both default loaders answer null, and their source keeps showing', async () => {
  assert.equal(await loadMermaidEngine(), null);
  assert.equal(await loadKatexEngine(), null);
  const { host } = await mount(block());
  assert.equal(sourceShown(host), true);
  assert.equal(failedLine(host), false, 'no engine is not a failure');
});

test('the loader is not called until a diagram mounts, and the source shows while it loads', async () => {
  const wait = deferred<null>();
  let calls = 0;
  const load = () => (calls++, wait.promise);
  assert.equal(calls, 0, 'importing and building the element ask for nothing');
  const element = block({ load });
  assert.equal(calls, 0);
  const { host } = await mount(element);
  assert.equal(calls, 1);
  assert.equal(sourceShown(host), true, 'the source is on screen while the engine loads');
  assert.equal(wrapper(host)!.getAttribute('aria-label'), `Diagram. ${SOURCE}`);
  wait.resolve(null);
  await flush();
  assert.equal(sourceShown(host), true);
  assert.equal(calls, 1);
});

test('two diagrams sharing a loader ask once, and each draws with the engine', async () => {
  let calls = 0;
  const wait = deferred<any>();
  const load = () => (calls++, wait.promise);
  const drawn: string[] = [];
  const engine = async (source: string, dark: boolean) => (drawn.push(`${dark}:${source}`), `<svg>${source}</svg>`);
  const present = (svg: string) => createElement('i', { 'data-drawn': svg });
  const first = await mount(block({ source: 'a', load, present }));
  const second = await mount(block({ source: 'b', load, present }));
  assert.equal(calls, 1);
  await act(async () => wait.resolve(engine));
  await flush();
  assert.equal(first.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>a</svg>');
  assert.equal(second.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>b</svg>');
  assert.deepEqual(drawn.sort(), ['false:a', 'false:b']);
  assert.equal(calls, 1, 'a third block asks the same loader and gets the one answer');
  await mount(block({ load }));
  assert.equal(calls, 1);
});

test('a drawing replaces the source only through present; without it the source stays', async () => {
  const load = async () => async () => '<svg>ok</svg>';
  const bare = await mount(block({ load }));
  assert.equal(sourceShown(bare.host), true);
  assert.equal(failedLine(bare.host), false);
  const drawn = await mount(block({ load, present: (svg: string) => createElement('i', { 'data-drawn': svg }) }));
  assert.equal(drawn.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>ok</svg>');
  assert.equal(sourceShown(drawn.host), false, 'the drawing replaced the source');
  assert.equal(
    wrapper(drawn.host)!.getAttribute('aria-label'),
    `Diagram. ${SOURCE}`,
    'the drawing is one stop that still reads the source',
  );
  const nothing = await mount(block({ load, present: () => null }));
  assert.equal(sourceShown(nothing.host), true, 'a presenter with nothing to show leaves the source');
});

test('a loader that throws or rejects leaves the source and says the diagram could not be drawn; the next diagram asks again', async () => {
  for (const load of [
    async () => {
      throw new Error('chunk failed');
    },
    () => {
      throw new Error('sync');
    },
  ]) {
    const { host } = await mount(block({ load }));
    assert.equal(sourceShown(host), true);
    assert.equal(failedLine(host), true);
    assert.equal(wrapper(host)!.getAttribute('aria-label'), `Diagram. ${SOURCE}. ${RENDER_STRINGS.diagramFailed}`);
  }
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) throw new Error('first try fails');
    return async () => '<svg/>';
  };
  const present = (svg: string) => createElement('i', { 'data-drawn': svg });
  const one = await mount(block({ load: flaky, present }));
  assert.equal(failedLine(one.host), true);
  const two = await mount(block({ load: flaky, present }));
  assert.equal(calls, 2, 'a failed load is tried again by the next diagram that mounts');
  assert.equal(two.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg/>');
});

test('an engine that rejects or throws on this source keeps the source and says so; a good source after it draws', async () => {
  const bad = (source: string) => source.includes('bad');
  const load = async () => async (source: string) => {
    if (bad(source)) throw new Error('parse error');
    return `<svg>${source}</svg>`;
  };
  const sync = async () => (): Promise<string> => {
    throw new Error('sync parse error');
  };
  const present = (svg: string) => createElement('i', { 'data-drawn': svg });
  const broken = await mount(block({ load, present, source: 'bad graph' }));
  assert.equal(sourceShown(broken.host, 'bad graph'), true);
  assert.equal(failedLine(broken.host), true);
  const thrown = await mount(block({ load: sync, present }));
  assert.equal(sourceShown(thrown.host), true);
  assert.equal(failedLine(thrown.host), true);
  // the same block gets a new source: the old failure is not shown for it
  await broken.render(block({ load, present, source: 'good graph' }));
  assert.equal(failedLine(broken.host), false);
  assert.equal(broken.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>good graph</svg>');
});

test('a new theme draws again with the new darkness; a new loader waits for its own engine', async () => {
  const seen: boolean[] = [];
  const load = async () => async (_: string, dark: boolean) => (seen.push(dark), `<svg>${dark}</svg>`);
  const present = (svg: string) => createElement('i', { 'data-drawn': svg });
  const m = await mount(block({ load, present }));
  assert.equal(m.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>false</svg>');
  await m.render(block({ load, present, theme: { ...theme, dark: true } }));
  assert.equal(m.host.querySelector('[data-drawn]')!.getAttribute('data-drawn'), '<svg>true</svg>');
  assert.deepEqual(seen, [false, true]);
  // another loader: the first engine's drawing is not shown for it while it loads
  const wait = deferred<any>();
  await m.render(block({ load: () => wait.promise, present, theme: { ...theme, dark: true } }));
  assert.equal(m.host.querySelector('[data-drawn]'), null);
  assert.equal(sourceShown(m.host), true);
});

test('a diagram that unmounts before its loader or its engine answers never updates state', async () => {
  const errors = await consoleErrors(async () => {
    for (const settle of [
      (w: any) => w.resolve(async () => '<svg/>'),
      (w: any) => w.resolve(null),
      (w: any) => w.reject(new Error('late')),
    ]) {
      const wait = deferred<any>();
      const m = await mount(block({ load: () => wait.promise }));
      await m.unmount();
      await act(async () => settle(wait));
      await flush();
    }
    for (const settle of [(w: any) => w.resolve('<svg/>'), (w: any) => w.reject(new Error('late draw'))]) {
      const drawing = deferred<string>();
      const m = await mount(block({ load: async () => () => drawing.promise }));
      await m.unmount();
      await act(async () => settle(drawing));
      await flush();
    }
  });
  assert.deepEqual(errors, []);
});

test('a source with markup or script in it stays text and runs nothing', async () => {
  const hostile = '<script>globalThis.__ran = true</script>\ngraph TD\n  A["<img src=x onerror=alert(1)>"] --> B';
  const { host } = await mount(block({ source: hostile }));
  assert.equal(sourceShown(host, hostile), true);
  assert.equal(host.querySelector('script, img'), null);
  assert.equal((globalThis as any).__ran, undefined);
  // and when an engine hands back markup, this component never injects it: only the presenter decides what it becomes
  const { host: other } = await mount(block({ source: hostile, load: async () => async () => '<script>globalThis.__ran = true</script>' }));
  assert.equal(other.querySelector('script'), null);
  assert.equal((globalThis as any).__ran, undefined);
});

test('engineOf asks a loader once and returns the same answer, even for a loader that answers null', async () => {
  let calls = 0;
  const load = async () => (calls++, null);
  assert.equal(await engineOf(load), null);
  assert.equal(await engineOf(load), null);
  assert.equal(calls, 1);
});
