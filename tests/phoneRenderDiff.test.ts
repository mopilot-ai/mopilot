// The diff renderer from props alone: file headers (with their counts), hunks, added, removed and context lines, what VoiceOver reads, a binary or malformed text, collapsing, and a 5,000-line diff mounted a window at a time.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';

const diffPath = '../mobile/src/ui/render/Diff';
const contractPath = '../mobile/src/ui/render/contract';
const { Diff, DIFF_WINDOW } = await import(diffPath);
const { RENDER_STRINGS } = await import(contractPath);

const theme = {
  ink: '#111',
  inkMuted: '#555',
  inkFaint: '#888',
  link: '#06c',
  line: '#ddd',
  surface: '#fff',
  sunken: '#eee',
  codeInk: '#222',
  codeBg: '#f8f8f8',
  quoteBar: '#ccc',
  addBg: '#dfd',
  delBg: '#fdd',
  syntax: {},
  fonts: { sans: 'S', serif: 'Ser', mono: 'Mono' },
  sizes: { body: 16, small: 13, code: 12 },
  weights: { regular: '400', semibold: '600' },
  headings: {
    1: { fontSize: 24, lineHeight: 30, fontWeight: '600' },
    2: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
    3: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
    4: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
    5: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
    6: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  },
  dark: false,
};

const mounted: any[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function show(props: object, strings: object = RENDER_STRINGS) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const render = (next: object) => act(async () => root.render(createElement(Diff, { theme, strings, ...next })));
  await render(props);
  await flush();
  return { host, render };
}
const labels = (host: Element, selector: string) => [...host.querySelectorAll(selector)].map((e) => e.getAttribute('aria-label'));
const style = (el: Element | null) => JSON.parse(el?.getAttribute('data-style') ?? '{}');

const GIT = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,3 +10,3 @@ function f()',
  ' keep',
  '-old <b>x</b>',
  '+new',
  ' end',
].join('\n');

test('a file header, a hunk and the lines are drawn, tinted and spoken', async () => {
  const { host } = await show({ diff: GIT });
  assert.deepEqual(labels(host, '[role="header"]'), ['src/a.ts. Lines added: 1. Lines removed: 1']);
  assert.match(host.textContent!, /src\/a\.ts\+1 −1/);
  assert.deepEqual(labels(host, '[aria-label^="Lines "]'), ['Lines 10 to 12']);
  assert.deepEqual(
    labels(host, '[aria-label^="Added line"], [aria-label^="Removed line"], [aria-label^="Line "]').filter((l) => !/^Lines /.test(l!)),
    ['Line 10: keep', 'Removed line 11: old <b>x</b>', 'Added line 11: new', 'Line 12: end'],
  );
  const rows = [...host.querySelectorAll('[aria-label^="Added line"], [aria-label^="Removed line"], [aria-label^="Line "]')];
  assert.deepEqual(
    rows.map((r) => style(r).backgroundColor),
    [undefined, '#fdd', '#dfd', undefined],
  );
  assert.deepEqual(
    rows.map((r) => [...r.querySelectorAll('span')].map((s) => s.textContent)),
    [
      ['10', ' ', 'keep'],
      ['11', '−', 'old <b>x</b>'],
      ['11', '+', 'new'],
      ['12', ' ', 'end'],
    ],
  );
  assert.ok(host.textContent!.includes('@@ -10,3 +10,3 @@ function f()'));
  assert.equal(host.querySelectorAll('button[aria-label]').length, 0, 'no Show more for a short diff');
});

test('a rename names both paths, a binary file and a deletion say so, and every file has its own header', async () => {
  const { host } = await show({
    diff: [
      'diff --git a/old.ts b/new.ts',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/img.png b/img.png',
      'Binary files a/img.png and b/img.png differ',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-x',
      '@@ -3 +3 @@',
      '\\ No newline at end of file',
    ].join('\n'),
  });
  // the stray note after a hunk is kept as a line, and a hunk with only a note still has its header
  assert.deepEqual(labels(host, '[role="header"]'), [
    'old.ts → new.ts. Lines added: 0. Lines removed: 0',
    'img.png. Lines added: 0. Lines removed: 0',
    'gone.txt. Lines added: 0. Lines removed: 1',
  ]);
  assert.equal([...host.querySelectorAll('span')].filter((s) => s.textContent === RENDER_STRINGS.diffBinary).length, 1);
  assert.ok(labels(host, '[aria-label]').includes('No newline at end of file'));
});

test('a diff with no path in it (a bare hunk) still has a header that speaks its counts', async () => {
  const { host } = await show({ diff: '@@ -1 +1 @@\n-a\n+b' });
  assert.deepEqual(labels(host, '[role="header"]'), ['Lines added: 1. Lines removed: 1']);
});

test('the screen can speak the line words and the button in its own language', async () => {
  const strings = { ...RENDER_STRINGS, diffLineAdded: 'Hinzugefügt {n}: {text}', diffMore: 'Mehr {n}' };
  const { host } = await show({ diff: '@@ -1 +1 @@\n-a\n+b' }, strings);
  assert.ok(labels(host, '[aria-label]').includes('Hinzugefügt 1: b'));
  assert.ok(labels(host, '[aria-label]').includes('Removed line 1: a'), 'a word the screen did not change stays as it was');
});

test('empty and malformed text is shown as it came, never thrown on', async () => {
  for (const text of ['', 'not a diff at all\n  second line', '@@ broken @@', '--- a\n+++ b\n@@ -1 +1 @@\n?']) {
    const { host } = await show({ diff: text });
    assert.equal(host.querySelectorAll('[role="header"]').length, 0);
    const code = host.querySelector('[data-selectable="true"]');
    assert.equal(code?.textContent, text);
  }
});

test('collapsed shows only the file headers with their counts, and opens when the prop turns off', async () => {
  const { host, render } = await show({ diff: GIT, collapsed: true });
  assert.deepEqual(labels(host, '[role="header"]'), ['src/a.ts. Lines added: 1. Lines removed: 1']);
  assert.equal(host.querySelectorAll('[aria-label^="Added line"]').length, 0);
  assert.equal(host.textContent!.includes('@@'), false);
  await render({ diff: GIT, collapsed: false });
  assert.equal(host.querySelectorAll('[aria-label^="Added line"]').length, 1);
  const binary = await show({ diff: 'diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ', collapsed: true });
  assert.equal(binary.host.textContent!.includes(RENDER_STRINGS.diffBinary), false, 'a collapsed file shows its header only');
});

test('a 5,000-line diff mounts only the first window; Show more grows it by a window until all is shown', async () => {
  const body = Array.from({ length: 5000 }, (_, i) => `+line ${i}`).join('\n');
  const { host } = await show({ diff: `--- /dev/null\n+++ b/big.txt\n@@ -0,0 +1,5000 @@\n${body}` });
  const added = () => host.querySelectorAll('[aria-label^="Added line"]').length;
  // the hunk header takes one of the window's lines
  assert.equal(added(), DIFF_WINDOW - 1);
  assert.ok(host.querySelectorAll('div').length < 5 * DIFF_WINDOW, 'rows are windowed, not all 5,000 mounted');
  assert.deepEqual(labels(host, 'button[aria-label]'), [`Show more (${DIFF_WINDOW})`]);
  assert.equal(host.querySelector('button[aria-label]')!.textContent, `Show more (${DIFF_WINDOW})`);
  await click(`Show more (${DIFF_WINDOW})`);
  assert.equal(added(), 2 * DIFF_WINDOW - 1);
  for (let i = 0; i < 30; i++) {
    if (!host.querySelector('button[aria-label]')) break;
    await click(host.querySelector('button[aria-label]')!.textContent!);
  }
  assert.equal(added(), 5000);
  assert.equal(host.querySelectorAll('button[aria-label]').length, 0);
});

test('the last Show more names what is left, and a new diff text parses afresh', async () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `+l${i}`).join('\n');
  const { host, render } = await show({ diff: `@@ -0,0 +1,${DIFF_WINDOW + 5} @@\n${lines(DIFF_WINDOW + 5)}` });
  assert.deepEqual(labels(host, 'button[aria-label]'), ['Show more (6)']);
  await render({ diff: '@@ -0,0 +1 @@\n+only' });
  assert.equal(host.querySelectorAll('button[aria-label]').length, 0);
  assert.equal(host.querySelectorAll('[aria-label^="Added line"]').length, 1);
});
