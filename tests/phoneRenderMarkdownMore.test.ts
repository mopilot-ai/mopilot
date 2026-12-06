// The phone's Markdown renderer from props alone, part two: callouts, code, math and diagrams, a reply growing token by token, tone and tables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from './support/phone/component-kit';
import { draw, style, byText, links, labels, theme } from './support/phone/markdown-kit';

test('GitHub callouts show their kind, the quote body, and an ordinary quote is muted', async () => {
  const { host } = await draw(
    '> [!NOTE]\n> Remember **this**.\n\n> [!warning] \n\n> [!TIP]\n> tip text\n\n> not a callout [!NOTE]\n\n> plain',
  );
  const text = host.textContent!;
  assert.equal(text.split('[!').length, 2, 'only the quote that is no callout keeps its marker');
  assert.deepEqual(
    [...host.querySelectorAll('span')]
      .filter((el) => ['Note', 'Warning', 'Tip'].includes(el.textContent!))
      .map((el) => [el.textContent, style(el).fontWeight, style(el).color]),
    [
      ['Note', '600', '#06c'],
      ['Warning', '600', '#06c'],
      ['Tip', '600', '#06c'],
    ],
  );
  assert.ok(text.includes('Remember this.'));
  assert.ok(text.includes('tip text'));
  assert.ok(text.includes('not a callout [!NOTE]'));
  // a quote that opens with a list or with emphasis is no callout either
  const other = await draw('> - item\n\n> **[!NOTE]** x\n\n> ```\n> code\n> ```');
  assert.ok(other.host.textContent!.includes('[!NOTE] x'));
  assert.ok(byText(other.host, 'Note') === undefined);
  const plain = byText(host, 'plain')!;
  assert.equal(style(plain).color, '#555');
  const note = byText(host, 'Note')!.parentElement!;
  assert.deepEqual([style(note).borderLeftColor, style(note).backgroundColor], ['#06c', '#eee']);
  assert.equal(style(plain.parentElement).borderLeftColor, '#ccc');
});

test('fenced code is the Code block with its language and Copy; a fence with no language is plain code', async () => {
  const { host, calls } = await draw('```ts\nconst a = 1;\n```\n\n```\nplain words\n```\n\n    indented code');
  assert.deepEqual(
    labels(host).filter((l) => /code block/i.test(l)),
    ['ts code block, lines: 1. const a = 1;', 'Code block, lines: 1. plain words', 'Code block, lines: 1. indented code'],
  );
  assert.equal(host.querySelectorAll('button[aria-label="Copy"]').length, 3);
  assert.equal(style([...host.querySelectorAll('[data-selectable] span')][0]).color, '#a00');
  assert.deepEqual(calls.copies, []);
  await act(async () => (host.querySelector('button[aria-label="Copy"]') as HTMLElement).click());
  assert.deepEqual(calls.copies, ['const a = 1;']);
  // an unclosed fence (a reply still arriving) is a code block too
  const open = await draw('```py\nprint(1)', { streaming: true });
  assert.ok(labels(open.host).includes('py code block, lines: 1. print(1)'));
  // a code block does not need the screen to copy
  const noCopy = await draw('```\nx\n```', { actions: { openLink: () => {} } });
  assert.equal(noCopy.host.querySelector('button[aria-label]'), null);
});

test('a very long reply with a long code block draws completely', async () => {
  const body = Array.from({ length: 400 }, (_, i) => `const row${i} = ${i};`).join('\n');
  const { host } = await draw(
    `Intro paragraph.\n\n\`\`\`js\n${body}\n\`\`\`\n\n${Array.from({ length: 300 }, (_, i) => `- item ${i}`).join('\n')}\n\nThe end.`,
  );
  assert.ok(labels(host).some((l) => l.startsWith('js code block, lines: 400. const row0 = 0;')));
  assert.ok(host.textContent!.includes('item 299'));
  assert.ok(host.textContent!.includes('The end.'));
});

test('math reaches the formula component through the props: inline, display, a bracket form and a math fence; an open $$ stays text', async () => {
  const asked: Array<[string, boolean]> = [];
  let loads = 0;
  const loadKatex = async () => {
    loads += 1;
    return (tex: string, display: boolean) => (asked.push([tex, display]), `<m>${tex}</m>`);
  };
  const { host } = await draw(
    'Euler: $e^{i\\pi}=-1$ and \\(a+b\\).\n\n$$\\int_0^1 x\\,dx$$\n\n\\[ y = mx \\]\n\n```math\nz^2\n```\n\n[$link$](https://a.test)',
    { loadKatex },
  );
  assert.ok(loads >= 1);
  assert.deepEqual(
    asked.sort((a, b) => a[0].localeCompare(b[0])),
    [
      ['\\int_0^1 x\\,dx', true],
      ['a+b', false],
      ['e^{i\\pi}=-1', false],
      ['y = mx', true],
      ['z^2', true],
    ].sort((a: any, b: any) => a[0].localeCompare(b[0])),
  );
  assert.deepEqual(
    labels(host)
      .filter((l) => l.startsWith('Formula'))
      .sort(),
    ['Formula. \\int_0^1 x\\,dx', 'Formula. a+b', 'Formula. e^{i\\pi}=-1', 'Formula. y = mx', 'Formula. z^2'].sort(),
  );
  // the link's label keeps its source and the link still works as a link
  assert.deepEqual(
    links(host).map((l) => l.textContent),
    ['$link$'],
  );
  // an open $$ block while the reply arrives, and a text with no math, never ask for the engine
  const open = await draw('before\n\n$$\nx^2', { loadKatex: async () => assert.fail('no formula yet'), streaming: true });
  assert.ok(open.host.textContent!.includes('$$'));
});

test('a mermaid fence reaches the diagram component through the props, and only once the reply has stopped', async () => {
  const drawn: Array<[string, boolean]> = [];
  const loadMermaid = async () => async (source: string, dark: boolean) => (drawn.push([source, dark]), '<svg/>');
  const source = 'Here:\n\n```mermaid\ngraph TD; A-->B\n```\n\nDone.';
  const live = await draw(source, { loadMermaid, streaming: true });
  assert.deepEqual(drawn, [], 'while it arrives the diagram stays code');
  assert.ok(labels(live.host).includes('mermaid code block, lines: 1. graph TD; A-->B'));
  await live.again(source, { loadMermaid, streaming: false });
  assert.deepEqual(drawn, [['graph TD; A-->B', false]]);
  assert.ok(labels(live.host).some((l) => l.startsWith('Diagram')));
  // a fence still open is code even when the reply has stopped, and a dark theme is passed on
  const open = await draw('```mermaid\ngraph TD; A-->B', { loadMermaid });
  assert.ok(labels(open.host).includes('mermaid code block, lines: 1. graph TD; A-->B'));
  const dark = await draw('```Mermaid\ngraph LR; C-->D\n```', { loadMermaid, theme: { ...theme, dark: true } });
  assert.deepEqual(drawn.at(-1), ['graph LR; C-->D', true]);
  assert.ok(dark.host);
});

test('a reply growing token by token draws at every step, with half-written fences, tables, links, emphasis and math', async () => {
  const reply = [
    'Intro **bold',
    '',
    '```ts',
    'const a = 1;',
    '',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '[link](https://exam',
    'ple.com) and $x^2',
    '$ end',
    '',
    '$$',
    'y',
    '$$',
    '',
  ].join('\n');
  const v = await draw('', { streaming: true });
  const seen: number[] = [];
  for (let end = 1; end <= reply.length; end += 1) {
    await v.again(reply.slice(0, end), { streaming: true });
    seen.push(v.host.textContent!.length);
  }
  assert.equal(seen.length, reply.length);
  // while it arrives the open markup of the last block is closed, so no marker shows; once it has stopped the text is drawn as written
  const bold = await draw('Intro **bold', { streaming: true });
  assert.ok(bold.host.textContent === 'Intro bold');
  await bold.again('Intro **bold', { streaming: false });
  assert.equal(bold.host.textContent, 'Intro **bold');
  await v.again(reply, { streaming: false });
  assert.ok(v.host.textContent!.includes('const a = 1;'));
  // half a table is text until its separator row arrives, then a table
  const t = await draw('| a | b |\n', { streaming: true });
  assert.ok(t.host.textContent!.includes('| a | b |'));
  await t.again('| a | b |\n|---|---|\n| 1 | 2 |', { streaming: true });
  assert.ok(!t.host.textContent!.includes('|'));
  // the link half-typed has no tap target until it is whole; whole, it has one
  const l = await draw('see [the docs](https://exam', { streaming: true });
  assert.deepEqual(links(l.host), []);
  await l.again('see [the docs](https://example.com/d)', { streaming: true });
  assert.equal(links(l.host).length, 1);
  assert.deepEqual(l.calls.links, []);
});

test('blocks finished while a reply grows are not drawn again', async () => {
  const v = await draw('First paragraph.\n\nSecond', { streaming: true });
  const first = byText(v.host, 'First paragraph.');
  await v.again('First paragraph.\n\nSecond paragraph.\n\nThird', { streaming: true });
  assert.equal(byText(v.host, 'First paragraph.'), first, 'the same element');
  assert.ok(v.host.textContent!.includes('Third'));
  // another reply's text starts afresh
  await v.again('Something else entirely', { streaming: true });
  assert.equal(v.host.textContent, 'Something else entirely');
  // an empty reply draws nothing
  await v.again('');
  assert.equal(v.host.textContent, '');
});

test('the tone sets the prose: sans by default, serif for a reply, with looser spacing', async () => {
  const sans = await draw('Body text');
  assert.deepEqual(
    [
      style(byText(sans.host, 'Body text')).fontFamily,
      style(byText(sans.host, 'Body text')).lineHeight,
      style(sans.host.firstElementChild).gap,
    ],
    ['S', 23, 8],
  );
  const serif = await draw('Body text', { tone: 'serif' });
  assert.deepEqual(
    [
      style(byText(serif.host, 'Body text')).fontFamily,
      style(byText(serif.host, 'Body text')).lineHeight,
      style(serif.host.firstElementChild).gap,
    ],
    ['Ser', 25, 12],
  );
  assert.equal(style(byText(serif.host, 'Body text')).color, '#111');
});

test('a malformed table is a paragraph of its text, and a ragged one is padded', async () => {
  const bad = await draw('| a | b |\n| 1 | 2 |\n\nafter');
  assert.ok(bad.host.textContent!.includes('| a | b |'));
  assert.equal(bad.host.querySelectorAll('[role="header"]').length, 0);
  const ragged = await draw('| h1 | h2 | h3 |\n|---|---|---|\n| only |\n| a | b | c | extra |');
  assert.ok(byText(ragged.host, 'only') && byText(ragged.host, 'c'));
  assert.ok(!ragged.host.textContent!.includes('extra'));
});

test('a line break, a <br> in a cell and a hard break each start a new line', async () => {
  const { host } = await draw('one  \ntwo\n\n| a |\n|---|\n| x<br>y |');
  assert.ok(host.textContent!.includes('one\ntwo'));
  assert.ok(byText(host, 'x\ny'));
  assert.ok(!host.textContent!.includes('<br>'));
});
