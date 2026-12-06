// The phone's Markdown parser: replies become one tree (blocks, inline, math, tasks, footnotes), a reply that is still arriving closes its open markup, and a growing reply keeps the blocks it has finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const dir = '../mobile/vendor/orca/render/markdown/';
const { parseMobileMarkdownTree } = await import(`${dir}tree`);
const { parseGrowingMobileMarkdownTree } = await import(`${dir}growing-tree`);
const { mobileMarkdownTableColumnWidths } = await import(`${dir}table-columns`);
const { highlightMobileCode } = await import(`${dir}syntax`);
const { plainText } = await import(`${dir}plain-text`);
const { findProseUrlEnd, splitAtProseUrlTerminators } = await import(`${dir}prose-url-boundary`);

/** A tree as plain data without source positions, so a test reads shapes. */
const strip = (node: unknown): any => JSON.parse(JSON.stringify(node, (key, value) => (key === 'position' ? undefined : value)));
const parse = (source: string, growing = false) => strip(parseMobileMarkdownTree(source, growing));
const first = (source: string, growing = false) => parse(source, growing).children[0];
/** The inline nodes of a one-paragraph reply. */
const inline = (source: string, growing = false) => first(source, growing).children;

test('headings, paragraphs, quotes, rules and nested lists keep their structure', () => {
  const root = parse(
    ['# One', '### Three', '', 'a paragraph', '', '> quoted', '', '---', '', '3. three', '4. four', '   - nested', '', '- bullet'].join(
      '\n',
    ),
  );
  assert.deepEqual(
    root.children.map((n: any) => n.type),
    ['heading', 'heading', 'paragraph', 'blockquote', 'thematicBreak', 'list', 'list'],
  );
  assert.deepEqual([root.children[0].depth, root.children[1].depth], [1, 3]);
  const ordered = root.children[5];
  assert.equal(ordered.ordered, true);
  assert.equal(ordered.start, 3);
  assert.equal(ordered.children[1].children[1].type, 'list');
  assert.equal(root.children[6].ordered, false);
});

test('inline markup: emphasis, strikethrough, code, links, images, breaks and CJK', () => {
  const nodes = inline('a **b** *c* ~~d~~ `e` [f](https://x.test/p) ![alt](https://x.test/i.png)  \ng');
  assert.deepEqual(
    nodes.map((n: any) => n.type),
    ['text', 'strong', 'text', 'emphasis', 'text', 'delete', 'text', 'inlineCode', 'text', 'link', 'text', 'image', 'break', 'text'],
  );
  assert.equal(nodes[9].url, 'https://x.test/p');
  assert.deepEqual([nodes[11].url, nodes[11].alt], ['https://x.test/i.png', 'alt']);
  assert.equal(inline('![](https://x.test/i.png)')[0].alt, null);
  // a soft line break stays a newline inside the text
  assert.deepEqual(inline('one\ntwo'), [{ type: 'text', value: 'one\ntwo' }]);
  // emphasis next to CJK punctuation still closes
  assert.equal(inline('这是**“重点”**，请看。')[1].type, 'strong');
  assert.equal(plainText(first('**x** and [y](u)')), 'x and y');
  assert.equal(plainText(inline('![the alt](u)')[0]), 'the alt');
  assert.equal(plainText({ type: 'image', url: 'u', alt: null }), '');
  assert.equal(plainText({ type: 'thematicBreak' }), '');
});

test('a <br> in text is a line break and any other tag stays the text it was', () => {
  assert.deepEqual(inline('a<br>b<BR/>c <i>d</i>'), [
    { type: 'text', value: 'a' },
    { type: 'break' },
    { type: 'text', value: 'b' },
    { type: 'break' },
    { type: 'text', value: 'c <i>d</i>' },
  ]);
});

test('raw HTML is text: a script and an image with a handler never become nodes', () => {
  const root = parse('<script>alert(1)</script>\n\nhello <img src=x onerror=alert(1)> there\n\n<div onclick="x()">block</div>');
  const types = JSON.stringify(root);
  assert.doesNotMatch(types, /"type":"(?:html|image|link)"/);
  assert.match(root.children[0].children[0].value, /^<script>alert\(1\)<\/script>$/);
  assert.match(root.children[1].children[0].value, /<img src=x onerror=alert\(1\)>/);
});

test('underscore emphasis stays literal beside path separators and words', () => {
  assert.deepEqual(inline('see a/__tests__/x.ts now'), [{ type: 'text', value: 'see a/__tests__/x.ts now' }]);
  assert.deepEqual(inline('__init__/x ok'), [{ type: 'text', value: '__init__/x ok' }]);
  assert.equal(inline('a __bold__ b')[1].type, 'strong');
  assert.equal(inline('a _it_ b')[1].type, 'emphasis');
});

test('links: autolinks end at prose punctuation and a javascript link still parses as a link node', () => {
  const nodes = inline('see https://example.com/a。次へ and https://example.com/b), then mail me@example.com');
  const urls = nodes.filter((n: any) => n.type === 'link').map((n: any) => n.url);
  assert.deepEqual(urls, ['https://example.com/a', 'https://example.com/b', 'mailto:me@example.com']);
  assert.equal(inline('[x](javascript:alert(1))')[0].url, 'javascript:alert(1)');
  assert.deepEqual(inline('[x](https://a.test "t")')[0].children, [{ type: 'text', value: 'x' }]);
  assert.equal(inline('https://a.test/x。y')[0].url, 'https://a.test/x');
  assert.equal(inline('see https://a.test/x。plain words').length, 3);
  assert.deepEqual(
    inline('mail me@example.com。后面没有链接').map((n: any) => n.type),
    ['text', 'link', 'text'],
  );
  assert.equal(findProseUrlEnd('https://a.test/x、y'), 16);
  assert.equal(findProseUrlEnd('https://a.test/x'), -1);
  assert.deepEqual(splitAtProseUrlTerminators('a。b'), ['a', '。', 'b']);
});

test('tables keep alignment, pad short rows, and a malformed one is a paragraph', () => {
  const table = first('| a | b | c | d |\n|:--|:-:|--:|---|\n| 1 | 2 |\n| x | y | z | w |');
  assert.equal(table.type, 'table');
  assert.deepEqual(table.align, ['left', 'center', 'right', null]);
  assert.equal(table.children.length, 3);
  // markdown-it pads a short row to the header's width
  assert.deepEqual(
    table.children[1].children.map((cell: any) => cell.children.length),
    [1, 1, 0, 0],
  );
  // no separator row: not a table
  assert.equal(first('| a | b |\n| 1 | 2 |').type, 'paragraph');
  assert.equal(first('| a | b |\n|---|').type, 'paragraph');
});

test('task lists, footnotes, fences and indented code', () => {
  const tasks = first('- [x] done\n- [ ] todo\n- plain\n- [x]');
  assert.deepEqual(
    tasks.children.map((item: any) => item.checked),
    [true, false, null, true],
  );
  assert.equal(tasks.children[0].children[0].children[0].value, 'done');
  const root = parse('Text[^n] here\n\n[^n]: the note');
  assert.deepEqual(root.children[0].children[1], { type: 'footnoteReference', identifier: 'n', label: 'n' });
  assert.equal(root.children[1].type, 'footnoteDefinition');
  assert.equal(root.children[1].label, 'n');
  const code = parse('```ts extra\nconst a = 1;\n```\n\n    indented\n\n```\nopen fence');
  assert.deepEqual(
    code.children.map((n: any) => [n.type, n.lang, n.value, n.closed]),
    [
      ['code', 'ts', 'const a = 1;', true],
      ['code', null, 'indented', true],
      ['code', null, 'open fence', false],
    ],
  );
  const quoted = first('> ```js\n> x\n> ```').children[0];
  assert.deepEqual([quoted.lang, quoted.closed], ['js', true]);
  assert.equal(first('> ```js\n> x').children[0].closed, false);
  assert.equal(first('```').closed, false);
});

test('math: $, $$, brackets and fences become formulas; prices and citations do not', () => {
  const nodes = inline('Euler $e^{i\\pi}$ and \\(a+b\\) and $$x$$ here');
  assert.deepEqual(
    nodes.filter((n: any) => n.type === 'inlineMath').map((n: any) => [n.value, n.display, n.source]),
    [
      ['e^{i\\pi}', false, '$e^{i\\pi}$'],
      ['a+b', false, '\\(a+b\\)'],
      ['x', true, '$$x$$'],
    ],
  );
  // a paragraph of only display formulas becomes display blocks
  const blocks = parse('$$a$$\n\n\\[b\\]\n\n$$\nc\n$$').children;
  assert.deepEqual(
    blocks.map((n: any) => [n.type, n.value]),
    [
      ['math', 'a'],
      ['math', 'b'],
      ['math', 'c'],
    ],
  );
  assert.deepEqual(first('```math\nx^2\n```'), { type: 'math', value: 'x^2', source: 'x^2' });
  assert.equal(first('```math\nx^2').type, 'code');
  // an unclosed block formula stays as its text while it arrives
  assert.deepEqual(first('$$\nx = 1'), { type: 'paragraph', children: [{ type: 'text', value: '$$\nx = 1' }] });
  // prices, spaced dollars, citations and shell variables are text
  for (const text of [
    'costs $5 or $10;',
    'a $ b $ c',
    'just \\[1, 2\\] cited',
    '$HOME and $PATH',
    'pay $3$4',
    'unterminated $x',
    'a `$x` b $y',
    'one \\(two\nthree\\)',
  ]) {
    assert.ok(!JSON.stringify(parse(text)).includes('"inlineMath"'), text);
  }
  // an inline formula inside a link label keeps its source as text
  assert.deepEqual(inline('[$x$](https://a.test)')[0].children, [{ type: 'text', value: '$x$' }]);
  // a block opener with text after its closer is inline math in a paragraph
  assert.equal(first('$$a$$ then more').type, 'paragraph');
  assert.equal(first('$$x$$ then more').children[0].type, 'inlineMath');
  // escaped dollars and run lengths
  assert.ok(!JSON.stringify(parse('\\$x\\$')).includes('"inlineMath"'));
  assert.equal(inline('a $$$x$$$')[1].type, 'inlineMath');
  assert.equal(inline('a $$$x$$')[1]?.type, undefined);
  assert.ok(inline('a\\\\$x$ b').some((n: any) => n.type === 'inlineMath'));
  // formulas on one line with only space between them are each a display block
  assert.deepEqual(
    parse('$$a$$ $$b$$').children.map((n: any) => [n.type, n.value]),
    [
      ['math', 'a'],
      ['math', 'b'],
    ],
  );
  // an opener that never closes, a block ended by a quote's end, a body with an escaped dollar, and a paragraph ended by a formula
  assert.equal(first('see \\(open only').type, 'paragraph');
  assert.equal(first('$$\na \\$ b\n$$').value, 'a \\$ b');
  assert.deepEqual(
    parse('text\n$$\nx\n$$').children.map((n: any) => n.type),
    ['paragraph', 'math'],
  );
  assert.equal(parse('\\[\n\\[ b\n\\] x').children[0].type, 'paragraph');
  assert.equal(parse('\\[1, 2').children[0].type, 'paragraph');
  // a formula in emphasis in a link label keeps its source
  assert.equal(
    JSON.stringify(inline('[**$x$**](https://a.test)')[0].children),
    JSON.stringify([{ type: 'strong', children: [{ type: 'text', value: '$x$' }] }]),
  );
  // a fence of formulas in a quote and a list closes with its container
  assert.equal(first('> $$\n> a\n> $$').children[0].type, 'math');
  assert.equal(first('- $$\n  a\n  $$').children[0].children[0].type, 'math');
  assert.equal(first('- $$\n  a\n- b').type, 'list');
  assert.equal(first('    $$\n    a').type, 'code');
});

test('a reply still arriving closes its last open markup, and only that', () => {
  assert.equal(inline('a **bold', true)[1].type, 'strong');
  assert.deepEqual(inline('a **bold', false), [{ type: 'text', value: 'a **bold' }]);
  assert.deepEqual(inline('half [link](https://a.te', true), [{ type: 'text', value: 'half link' }]);
  assert.equal(inline('plain text', true).length, 1);
  assert.deepEqual(parse('', true).children, []);
  // a lone * in an earlier block is no opener
  assert.equal(parse('2 * 3\n\nand **now', true).children[0].children[0].value, '2 * 3');
  // unfinished math stays as typed
  assert.equal(first('$$\nx *y', true).children[0].value, '$$\nx *y');
  assert.equal(first('see \\(a *b', true).children[0].value, 'see (a *b');
});

test('table columns are sized to their widest cell within bounds', () => {
  const widths = mobileMarkdownTableColumnWidths(
    [
      ['a', '名前', 'x'.repeat(80)],
      ['long text here', '多', 'y'],
    ],
    1,
  );
  assert.deepEqual(widths, [Math.round(14 * 7 + 17), 48, 220]);
  assert.deepEqual(mobileMarkdownTableColumnWidths([], 1), []);
  assert.deepEqual(mobileMarkdownTableColumnWidths([['a'], []], 2), [96]);
});

test('highlighting: a known language splits into tokens, others and huge code stay plain', () => {
  const ts = highlightMobileCode('const a = "x"; // c\n', 'typescript');
  assert.equal(ts.highlighted, true);
  assert.deepEqual(
    ts.segments.map((s: any) => s.kind),
    ['keyword', 'plain', 'string', 'plain', 'comment', 'plain'],
  );
  assert.equal(ts.segments.map((s: any) => s.text).join(''), 'const a = "x"; // c\n');
  assert.equal(highlightMobileCode('x', 'tsx').highlighted, true);
  assert.deepEqual(highlightMobileCode('', 'ts'), { segments: [{ text: '', kind: 'plain' }], highlighted: false });
  assert.deepEqual(highlightMobileCode('a b', 'nonsense-lang'), { segments: [{ text: 'a b', kind: 'plain' }], highlighted: false });
  assert.equal(highlightMobileCode('a b', 'plaintext').highlighted, false);
  assert.equal(highlightMobileCode('constructor', 'constructor').highlighted, false);
  // every kind a grammar gives comes back as one of the known kinds
  const kinds = new Set<string>();
  const samples: Array<[string, string]> = [
    ['css', 'a.b > #c { color: red; margin: 1px } /* x */ @media print {}'],
    ['python', 'def f(x: int) -> str:\n    """doc"""\n    return f"{x}" # c\n@dec\nclass A: pass\nTrue'],
    ['bash', 'echo "$HOME" | grep -e x # c\nfi'],
    ['xml', '<?xml version="1"?><a href="x">t</a><!-- c -->'],
    ['markdown', '# T\n> q\n- b\n`c`'],
    ['javascript', 'const f = async (x) => `t ${x}`; /re/g.test(1); null; class A extends B { m() {} } var v = 1.5;'],
    ['json', '{"a": [1, true, null]}'],
    ['sql', 'SELECT a FROM t WHERE b = 1 -- c'],
    ['java', '@Override public static void main(String[] a) { int n = 0; }'],
    ['diff', '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y'],
  ];
  for (const [language, code] of samples) for (const s of highlightMobileCode(code, language).segments) kinds.add(s.kind);
  for (const kind of kinds)
    assert.ok(['plain', 'comment', 'keyword', 'string', 'number', 'type', 'function', 'variable', 'meta', 'tag'].includes(kind), kind);
  for (const kind of ['comment', 'keyword', 'string', 'number', 'type', 'function', 'variable', 'meta', 'tag'])
    assert.ok(kinds.has(kind), `a sample reaches ${kind}`);
});

test('highlighting is bounded: long code is cut at a line, a segment flood stays plain, a grammar that throws stays plain', () => {
  const long = `// ${'x'.repeat(100)}\n`.repeat(500);
  assert.ok(long.length > 48_000);
  const cut = highlightMobileCode(long, 'javascript');
  assert.equal(cut.highlighted, true);
  assert.equal(cut.segments.map((s: any) => s.text).join(''), long);
  // no newline to cut at: cut at the limit
  const flat = highlightMobileCode('/'.repeat(50_000), 'javascript');
  assert.equal(flat.segments.map((s: any) => s.text).join('').length, 50_000);
  // more segments than the limit: plain
  const flood = highlightMobileCode('a=1;'.repeat(4000), 'javascript', 48_000, 10);
  assert.deepEqual([flood.highlighted, flood.segments.length], [false, 1]);
  // a value the grammar cannot read leaves the code as it is
  const unreadable = { length: 5, slice: () => 5 };
  assert.deepEqual(highlightMobileCode(unreadable as unknown as string, 'javascript'), {
    segments: [{ text: unreadable, kind: 'plain' }],
    highlighted: false,
  });
});

test('growing a reply token by token gives the same tree as parsing it whole, and keeps finished blocks', () => {
  const reply = [
    '# Title',
    '',
    'First paragraph with **bold** and `code`.',
    '',
    '- one',
    '',
    '- two',
    '',
    '```ts',
    'const a = 1;',
    '',
    'const b = 2;',
    '```',
    '',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '$$',
    'x^2',
    '$$',
    '',
    '> quote',
    '',
    'last line with $y$ and a [link](https://a.test)',
  ].join('\n');
  let cache: any = null;
  let previous: any;
  let kept = 0;
  for (let end = 1; end <= reply.length; end += 1) {
    const text = reply.slice(0, end);
    const grown = parseGrowingMobileMarkdownTree(cache, text, true);
    cache = grown.cache;
    assert.deepEqual(strip(grown.root), strip(parseMobileMarkdownTree(text, true)), `prefix of ${end}`);
    // a block finished earlier is the same node, not parsed again
    if (previous) kept += previous.children.filter((node: any, at: number) => grown.root.children[at] === node).length;
    previous = grown.root;
  }
  assert.ok(kept > 0, 'finished blocks are reused');
  // a text that does not continue the last one starts again
  const fresh = parseGrowingMobileMarkdownTree(cache, 'something else\n\nentirely', false);
  assert.equal(strip(fresh.root).children.length, 2);
  // a reply that stopped arriving is parsed as it is
  assert.deepEqual(strip(parseGrowingMobileMarkdownTree(null, '**x', false).root.children[0].children[0]), { type: 'text', value: '**x' });
});

test('growing falls back to a whole parse for references, footnotes and carriage returns, and waits on an open formula', () => {
  const cases = [
    'a\n\n[ref]: https://a.test\n\nsee [ref]',
    'one\n\ntext[^1]\n\n[^1]: note',
    'one\r\n\r\ntwo\r\n',
    'one\n\n$$\nx\n\ntwo\n\n$$\n\nend',
    'one\n\nsecond\n\n- a\n\n  b\n\n    code\n\n- c',
    'one\n\n\\[1, 2\n\nthree',
  ];
  for (const text of cases) {
    let cache: any = null;
    for (let end = 1; end <= text.length; end += 1) {
      const grown = parseGrowingMobileMarkdownTree(cache, text.slice(0, end), true);
      cache = grown.cache;
      assert.deepEqual(strip(grown.root), strip(parseMobileMarkdownTree(text.slice(0, end), true)), `${JSON.stringify(text)} at ${end}`);
    }
  }
  // references reached late: the earlier blocks are parsed again with them
  const late = parseGrowingMobileMarkdownTree(
    parseGrowingMobileMarkdownTree(null, 'see [ref]\n\nmore\n\n', true).cache,
    'see [ref]\n\nmore\n\n[ref]: https://a.test',
    true,
  );
  assert.equal(strip(late.root).children[0].children[1].type, 'link');
});
