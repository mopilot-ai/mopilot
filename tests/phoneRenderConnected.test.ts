// The renderers as a screen mounts them (R7): the design system's palette becomes the renderer's theme, the catalog's words become its strings, in both languages and both colour schemes.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const base = '../mobile/src/ui/render/';
const { ThemedMarkdown, ThemedCode, ThemedDiff } = await import(`${base}connected`);
const { useRenderStrings, useRenderTheme } = await import(`${base}useRender`);
const { RENDER_STRINGS } = await import(`${base}contract`);
const { showLocale } = await import(String('../mobile/src/ui/i18n'));

const mounted: Array<{ root: any; host: HTMLElement }> = [];
async function draw(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(element));
  await flush();
  return host;
}
afterEach(async () => {
  await showLocale('en');
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

const DIFF = '--- a/f.txt\n+++ b/f.txt\n@@ -1,1 +1,1 @@\n-old\n+new\n';
const labels = (host: HTMLElement) => [...host.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')!);

test('the catalog supplies every word the renderers use, and English matches the defaults', async () => {
  let seen: any;
  await draw(
    createElement(() => {
      seen = useRenderStrings();
      return null;
    }),
  );
  assert.deepEqual(Object.keys(seen).sort(), Object.keys(RENDER_STRINGS).sort());
  assert.deepEqual(seen, RENDER_STRINGS);
});

test('the theme carries the palette, the fonts and the type sizes of the app', async () => {
  let seen: any;
  await draw(
    createElement(() => {
      seen = useRenderTheme();
      return null;
    }),
  );
  assert.match(seen.ink, /^#/);
  assert.equal(seen.codeBg, seen.sunken);
  assert.equal(seen.sizes.body, 17);
  assert.equal(typeof seen.fonts.mono, 'string');
  assert.equal(seen.dark, false);
});

test('a reply, a code block and a diff are spoken in the shown language', async () => {
  const actions = { openLink: () => undefined };
  const md = await draw(createElement(ThemedMarkdown, { source: '```ts\nconst a = 1;\n```', actions }));
  assert.ok(labels(md).some((l) => l.startsWith('ts code block, lines: 1')));
  const code = await draw(createElement(ThemedCode, { code: 'x', language: null }));
  assert.ok(labels(code).some((l) => l.startsWith('Code block, lines: 1')));
  const diff = await draw(createElement(ThemedDiff, { diff: DIFF }));
  assert.ok(labels(diff).some((l) => l === 'Added line 1: new'));
  await showLocale('zh-Hans');
  const zh = await draw(createElement(ThemedDiff, { diff: DIFF }));
  assert.ok(labels(zh).some((l) => l === '新增第 1 行：new'));
  const zhCode = await draw(createElement(ThemedCode, { code: 'x', language: 'ts' }));
  assert.ok(labels(zhCode).some((l) => l.startsWith('ts 代码块，行数：1')));
});

test('a slot no word was given for is left as written', async () => {
  const contractPath = '../mobile/src/ui/render/contract';
  const { say } = await import(contractPath);
  assert.equal(say('{a} and {b}', { a: 1 }), '1 and {b}');
  assert.equal(say('plain'), 'plain');
});
