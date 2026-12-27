// The notebook parser: which output of a cell is shown, its limits, and hostile or half-written text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tooComplex,
  type Notebook,
  NOTEBOOK_HTML_CHARS,
  NOTEBOOK_OUTPUTS,
  NOTEBOOK_OUTPUT_CHARS,
  NOTEBOOK_PICTURE_BYTES,
  parseNotebook,
} from '../src/lib/previewNotebook.ts';
import { filePreviewKind, isBinaryPreviewPath } from '../shared/filePreview.mjs';

const book = (cells: unknown[], extra: object = {}) => parseNotebook(JSON.stringify({ nbformat: 4, cells, ...extra })) as Notebook;
const data = (bundle: object) =>
  book([{ cell_type: 'code', outputs: [{ output_type: 'display_data', data: bundle }] }]).cells[0].outputs[0];

test('the new extensions have their kinds, and only text kinds stay readable as text', () => {
  const kinds = ['a.ipynb', 'a.db', 'a.DB3', 'a.sqlite', 'a.sqlite3', 'a.epub', 'a.rtf', 'a.odt', 'a.ods', 'a.png', 'x.canvas.tsx', 'a.ts'];
  assert.deepEqual(kinds.map(filePreviewKind), [
    'notebook',
    'database',
    'database',
    'database',
    'database',
    'book',
    'rich',
    'rich',
    'workbook',
    'image',
    'canvas',
    'source',
  ]);
  assert.equal(isBinaryPreviewPath('a.ipynb'), false);
  assert.equal(isBinaryPreviewPath('a.ods'), true);
});

test('cells carry their source, count, language and outputs', () => {
  const parsed = book(
    [
      { cell_type: 'markdown', source: ['# Title\n', 'text', 5] },
      { cell_type: 'code', source: 'x = 1', execution_count: 3 },
      { cell_type: 'raw', source: 4 },
      null,
    ],
    { metadata: { language_info: { name: 'julia' } } },
  );
  assert.equal(parsed.language, 'julia');
  assert.deepEqual(
    parsed.cells.map((c) => [c.type, c.source, c.count]),
    [
      ['markdown', '# Title\ntext', null],
      ['code', 'x = 1', 3],
      ['raw', '', null],
      ['raw', '', null],
    ],
  );
  assert.equal(book([], { metadata: { kernelspec: { language: 'r' } } }).language, 'r');
  assert.equal(book([]).language, 'python');
});

test('the first output type that yields something is shown', () => {
  const png = Buffer.from('p').toString('base64');
  assert.deepEqual(data({ 'image/png': [png, '\n'], 'text/plain': 'x' }), { kind: 'picture', src: `data:image/png;base64,${png}` });
  assert.deepEqual(data({ 'image/jpeg': '"onerror=' }), { kind: 'picture', src: null });
  assert.deepEqual(data({ 'image/gif': 'A'.repeat(NOTEBOOK_PICTURE_BYTES * 2) }), { kind: 'picture', src: null });
  assert.match((data({ 'image/svg+xml': '<svg><script>1</script></svg>' }) as { src: string }).src, /^data:image\/svg\+xml;.*%3Cscript/);
  assert.deepEqual(data({ 'image/svg+xml': ' ' }), { kind: 'picture', src: null });
  assert.deepEqual(data({ 'text/html': '<b>x</b>', 'text/plain': 'x' }), {
    kind: 'html',
    text: '<b>x</b>',
    fallback: { kind: 'text', text: 'x' },
  });
  assert.deepEqual(data({ 'text/html': ' ', 'text/markdown': '**m**' }), { kind: 'markdown', text: '**m**' });
  assert.deepEqual(data({ 'text/latex': '$x$' }), { kind: 'latex', text: '$x$' });
  assert.deepEqual(data({ 'application/json': { a: 1 } }), { kind: 'text', text: '{\n  "a": 1\n}' });
  assert.deepEqual(data({ 'text/plain': '\u001b[31mred\u001b[0m' }), { kind: 'text', text: 'red' });
  for (const live of ['application/javascript', 'application/vnd.jupyter.widget-view+json'])
    assert.deepEqual(data({ [live]: {} }), { kind: 'notice', text: 'This output needs a running notebook.' });
  assert.equal(data({ 'application/pdf': 'x' }), undefined);
});

test('streams and errors are plain text without terminal codes, and long ones are cut', () => {
  const [out, err, raised, bare] = book([
    {
      cell_type: 'code',
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['a\n', 'b'] },
        { output_type: 'stream', name: 'stderr', text: 'x'.repeat(NOTEBOOK_OUTPUT_CHARS + 1) },
        { output_type: 'error', traceback: ['\u001b[1mKeyError\u001b[0m', 'line'] },
        { output_type: 'error' },
      ],
    },
  ]).cells[0].outputs as { text: string; tone?: string }[];
  assert.deepEqual([out.text, out.tone], ['a\nb', undefined]);
  assert.equal(err.tone, 'stderr');
  assert.ok(err.text.endsWith('(output cut here)'));
  assert.deepEqual([raised.text, raised.tone], ['KeyError\nline', 'error']);
  assert.equal(bare.text, 'Error: ');
});

test('outputs stop at the limit, attachments keep only pictures', () => {
  const png = Buffer.from('p').toString('base64');
  const parsed = book([
    { cell_type: 'code', outputs: Array(NOTEBOOK_OUTPUTS + 2).fill({ output_type: 'stream', text: 'x' }) },
    {
      cell_type: 'markdown',
      attachments: { 'a.png': { 'image/png': png }, 'b.html': { 'text/html': '<b>' }, 'c.png': { 'image/png': '!' } },
    },
  ]);
  assert.equal(parsed.cells[0].outputs.length, NOTEBOOK_OUTPUTS);
  assert.equal(parsed.cells[0].more, 2);
  assert.deepEqual([...parsed.cells[1].attachments.keys()], ['a.png']);
});

test('an older format is named, and a half-written or foreign file is refused', () => {
  assert.equal(parseNotebook('{"nbformat":3,"worksheets":[]}'), 'older');
  assert.throws(() => parseNotebook('{"nbformat":4,"cells":['));
  assert.throws(() => parseNotebook('[1]'), /Not a notebook/);
});

test('JSON nested too deep to write out gives way to plain text, and complexity is about size, nesting, emphasis and tables', () => {
  const deep = `${'['.repeat(20_000)}${']'.repeat(20_000)}`;
  const text = `{"nbformat":4,"cells":[{"cell_type":"code","source":"x","outputs":[{"output_type":"display_data","data":{"application/json":${deep},"text/plain":"deep"}}]}]}`;
  const book = parseNotebook(text) as Notebook;
  assert.deepEqual(book.cells[0].outputs, [{ kind: 'text', text: 'deep' }]);
  assert.equal(tooComplex('# Title\n\n- a\n> b **c** d_e'), false);
  for (const hostile of ['>'.repeat(50), `x\n${'1. '.repeat(50)}a`, '_'.repeat(5001), 'a'.repeat(50_001)]) assert.ok(tooComplex(hostile));
});

test('a picture inside the text does not count as words, wherever it is written', () => {
  const data = `data:image/png;base64,${'iVBORw0K'.repeat(10_000)}`;
  for (const cell of [`# Results\n\n![image.png](${data})`, `![plot][a]\n\n[a]: <${data}>`, `![plot][a]\n\n[a]:\t${data}`])
    assert.equal(tooComplex(cell), false);
  assert.ok(tooComplex(data), 'a wall of base64 that is no picture');
  assert.ok(tooComplex(`![a](${data})\n${'a'.repeat(50_001)}`), 'the words beside it still count');
  assert.ok(tooComplex(`![a](data:image/png;base64,${'A'.repeat(NOTEBOOK_HTML_CHARS)})`), 'too much of it');
});

test('a table counts by the cells it lays out, short rows filled up to the heading', () => {
  const table = (columns: number, rows: number, end = '\n') =>
    [`${'|a'.repeat(columns)}|`, `${'|-'.repeat(columns)}|`, ...Array(rows).fill('b')].join(end);
  assert.equal(tooComplex(table(20, 900)), false);
  for (const end of ['\n', '\r\n', '\r']) assert.ok(tooComplex(table(700, 700, end)), JSON.stringify(end));
  assert.ok(tooComplex(`> ${table(700, 700, '\n> ')}`), 'in a quote');
  // a blank line ends a table, and a rule or a heading's underline starts none
  assert.equal(tooComplex(`${table(700, 2)}\n\n${'b\n'.repeat(700)}`), false);
  assert.equal(tooComplex(`title\n---\n${'b\n'.repeat(20_000)}`), false);
});
