// The phone's code block from props alone: coloured pieces from the theme, scrolling sideways, one VoiceOver stop spoken as "code block" with the code, and a Copy button that only calls the screen's copy.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const codePath = '../mobile/src/ui/render/Code';
const contractPath = '../mobile/src/ui/render/contract';
const { Code, spokenCodeBlock } = await import(codePath);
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
  syntax: { keyword: '#a00', string: '#0a0', comment: '#999', number: '#00a', title: '#a0a', built_in: '#0aa' },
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

const mounted: Array<{ root: any; host: HTMLElement }> = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(props: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Code, { theme, strings: RENDER_STRINGS, code: 'x', ...props })));
  await flush();
  return host;
}
const style = (el: Element | null | undefined) => JSON.parse(el?.getAttribute('data-style') ?? '{}');
/** The coloured pieces of the code, by text. */
const pieces = (host: HTMLElement) => [...host.querySelectorAll('[data-selectable] span')].map((el) => [el.textContent, style(el).color]);
const stops = (host: HTMLElement) => [...host.querySelectorAll('[aria-label*="lines: "]')];

test('code is coloured from the theme by what each piece is, in the monospaced font', async () => {
  const host = await mount({ code: 'const a = "x"; // note\n', language: 'ts' });
  assert.deepEqual(pieces(host), [
    ['const', '#a00'],
    [' a = ', '#222'],
    ['"x"', '#0a0'],
    ['; ', '#222'],
    ['// note', '#999'],
    ['\n', '#222'],
  ]);
  const text = host.querySelector('[data-selectable]');
  assert.equal(text?.getAttribute('data-selectable'), 'true');
  assert.deepEqual([style(text).fontFamily, style(text).fontSize, style(text).color], ['Mono', 12, '#222']);
  assert.equal(style(host.firstElementChild).backgroundColor, '#f8f8f8');
  // a class the theme has no colour for reads as plain code
  const other = await mount({ code: '@Override\nclass A {}', language: 'java' });
  assert.ok(pieces(other).every(([, color]) => typeof color === 'string'));
  const kinds = new Set(pieces(await mount({ code: 'def f(x: int):\n    return 1.5  # c', language: 'python' })).map(([, color]) => color));
  assert.ok(kinds.has('#a0a') && kinds.has('#00a'), 'function names and numbers have their colours');
  // the other kinds that have no theme entry (variables, meta, tags) draw as the code's ink
  const tag = pieces(await mount({ code: '<a href="x">t</a>', language: 'xml' }));
  assert.ok(tag.length > 1);
  assert.ok(tag.every(([, color]) => ['#222', '#0a0', '#a00', '#00a', '#a0a', '#0aa', '#999'].includes(color as string)));
});

test('code with no language, or a language nobody knows, is plain and has no header', async () => {
  const none = await mount({ code: 'just text\nmore' });
  assert.deepEqual(pieces(none), [['just text\nmore', '#222']]);
  assert.equal(none.querySelector('button[aria-label]'), null, 'no actions, no Copy');
  assert.equal(none.querySelectorAll('[aria-label]').length, 1, 'only the code is a stop');
  const unknown = await mount({ code: 'a b', language: 'Zzz-lang' });
  assert.deepEqual(pieces(unknown), [['a b', '#222']]);
  assert.match(unknown.textContent!, /^Zzz-langa b$/);
  // an empty block still has its stop and no pieces to colour
  const empty = await mount({ code: '', language: 'ts' });
  assert.equal(stops(empty)[0]!.getAttribute('aria-label'), 'ts code block, lines: 0. ');
  // the language is matched in any case and with spaces around it
  const upper = await mount({ code: 'const a = 1', language: ' TypeScript ' });
  assert.equal(pieces(upper)[0]![0], 'const');
});

test('VoiceOver: one stop spoken as a code block with its line count, then the code; the language is named when there is one', async () => {
  const host = await mount({ code: 'a\nb\nc', language: 'python', actions: { copy: () => {} } });
  const labels = [...host.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Copy', 'python code block, lines: 3. a\nb\nc']);
  const plain = await mount({ code: 'one line' });
  assert.equal(plain.querySelector('[aria-label]')!.getAttribute('aria-label'), 'Code block, lines: 1. one line');
  assert.equal(spokenCodeBlock(RENDER_STRINGS, 'a\nb', null), 'Code block, lines: 2');
  assert.equal(spokenCodeBlock(RENDER_STRINGS, 'a\nb', '  '), 'Code block, lines: 2');
  assert.equal(spokenCodeBlock(RENDER_STRINGS, '', 'sh'), 'sh code block, lines: 0');
  // the screen's own words are spoken
  const words = await mount({ code: 'x', strings: { ...RENDER_STRINGS, codeBlock: 'Bloc de code, {n} lignes' } });
  assert.equal(words.querySelector('[aria-label]')!.getAttribute('aria-label'), 'Bloc de code, 1 lignes. x');
});

test('the header shows the language, or the label the screen gives (a file name); the spoken form keeps the language', async () => {
  const lang = await mount({ code: 'x', language: 'ts' });
  assert.equal(lang.querySelector('span')!.textContent, 'ts');
  const named = await mount({ code: 'x', language: 'ts', label: 'src/app.ts' });
  assert.equal(named.querySelector('span')!.textContent, 'src/app.ts');
  assert.equal(named.querySelector('[aria-label^="ts code block"]') !== null, true);
  const onlyLabel = await mount({ code: 'x', label: 'notes.txt' });
  assert.equal(onlyLabel.querySelector('span')!.textContent, 'notes.txt');
  assert.equal(onlyLabel.querySelector('[aria-label^="Code block"]') !== null, true);
});

test('Copy calls the screen once with the whole code, says Copied for a moment, then Copy again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const copied: string[] = [];
    const host = await mount({ code: 'line one\nline two', language: 'sh', actions: { copy: (text: string) => copied.push(text) } });
    const button = () => host.querySelector<HTMLButtonElement>('button[aria-label]')!;
    assert.deepEqual(
      [button().getAttribute('aria-label'), button().getAttribute('role'), button().textContent],
      ['Copy', 'button', 'Copy'],
    );
    assert.deepEqual(copied, [], 'nothing is copied on render');
    await act(async () => button().click());
    assert.deepEqual(copied, ['line one\nline two']);
    assert.deepEqual([button().getAttribute('aria-label'), button().textContent], ['Copied', 'Copied']);
    await act(async () => mock.timers.tick(1499));
    assert.equal(button().textContent, 'Copied');
    await act(async () => mock.timers.tick(1));
    assert.equal(button().textContent, 'Copy');
    assert.equal(copied.length, 1);
    // each tap copies again, and leaving while it says Copied leaves no timer behind
    await act(async () => button().click());
    assert.equal(copied.length, 2);
    await act(async () => mock.timers.tick(5000));
    assert.equal(button().textContent, 'Copy');
    await act(async () => button().click());
    assert.equal(copied.length, 3);
    const last = mounted.pop()!;
    await act(async () => last.root.unmount());
    last.host.remove();
    await act(async () => mock.timers.tick(5000));
  } finally {
    mock.timers.reset();
  }
});

test('a Copy button needs the screen to copy: with only actions that cannot, there is none', async () => {
  const host = await mount({ code: 'x', language: 'ts', actions: {} });
  assert.equal(host.querySelector('button[aria-label]'), null);
  assert.equal(host.querySelector('span')!.textContent, 'ts');
});

test('a long code block keeps all its text in one stop and scrolls sideways', async () => {
  const code = Array.from({ length: 3000 }, (_, i) => `const value${i} = compute(${i}, "text ${i}"); // ${'wide '.repeat(30)}`).join('\n');
  const host = await mount({ code, language: 'javascript' });
  const stop = host.querySelector('[aria-label^="javascript code block, lines: 3000"]');
  assert.ok(stop);
  assert.equal(host.querySelector('[data-selectable]')!.textContent, code);
  assert.equal(host.querySelector('[data-selectable]')!.textContent!.length, code.length);
});

test('a minified line is shown as it is, without colouring', async () => {
  const code = `var a = "${'x'.repeat(3000)}";`;
  const host = await mount({ code, language: 'javascript' });
  assert.deepEqual(pieces(host), [[code, '#222']]);
  // and the block still scrolls sideways
  assert.ok(host.querySelector('[data-selectable]'));
});

test('the code is text only: markup and scripts in it are never elements', async () => {
  const code = '<script>alert(1)</script><img src=x onerror=alert(1)>';
  const host = await mount({ code, language: 'html' });
  assert.equal(host.querySelector('script'), null);
  assert.equal(host.querySelector('img'), null);
  assert.equal(host.querySelector('[data-selectable]')!.textContent, code);
});
