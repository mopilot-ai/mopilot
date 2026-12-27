// A notebook in the Files pane and from a machine: nothing runs or loads from outside, and its source stays reachable.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render, markdownStub } from './support/shell-panels-kit.ts';
import { popoverStubs } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

let text = '';
const opened: string[] = [];
installNativeStub({
  fs: {
    readText: async () => text,
    readPreview: async () => ({ kind: 'text', text: '' }),
    readDatabase: () => Promise.reject(Error('no')),
  },
});
mock.module('../src/session/open.ts', {
  namedExports: {
    openFile: (p: string) => opened.push(`file ${p}`),
    openUrl: (u: string) => opened.push(u),
    openPath: () => {},
    openMessagePath: () => {},
    revealPath: () => {},
  },
});
mock.module('../src/session/clipboard.ts', { namedExports: { copyText: () => {} } });
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs() });
const stub = markdownStub({ dark: false });
mock.module('../src/components/markdown/Markdown.tsx', {
  namedExports: {
    ...stub,
    CodeBlock: (props: { code: string; lang: string }) => {
      if (props.code === 'BOOM') throw new RangeError('Maximum call stack size exceeded');
      return createElement(stub.CodeBlock as any, props);
    },
  },
});
mock.module('../src/lib/highlight.ts', {
  namedExports: { highlight: async (s: string) => s, langFromPath: (p: string) => (p.endsWith('.md') ? 'markdown' : 'text') },
});
mock.module('../src/components/panels/DiffPanel.tsx', { namedExports: { LangIcon: () => null } });
mock.module('../src/components/panels/files/RemoteText.tsx', {
  namedExports: { RemoteText: ({ text }: { text: string }) => createElement('pre', { className: 'remote-source' }, text) },
});
const { createElement, act, Suspense } = await import('react');
const h = createElement;
const { FilePreview } = await import('../src/components/panels/files/FilePreview.tsx');
const { FileNotebookPreview, notebookPicture, NOTEBOOK_CELLS } = await import('../src/components/panels/FileNotebookPreview.tsx');
const { NOTEBOOK_MARKDOWN_CHARS, NOTEBOOK_OUTPUT_CHARS, NOTEBOOK_HTML_CHARS } = await import('../src/lib/previewNotebook.ts');
const { SafeHtml, SAFE_HTML_DEPTH, SAFE_HTML_NODES } = await import('../src/components/panels/SafeHtml.tsx');
const { RemoteNotebook } = await import('../src/components/panels/files/RemoteNotebook.tsx');
const { PaneClosed } = await import('../src/lib/paneClosed.ts');

const PNG = Buffer.from('png').toString('base64');
const notebook = (cells: unknown[]) => JSON.stringify({ nbformat: 4, cells });
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
const press = async (host: Element, label: string) => {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
  assert.ok(button, label);
  await act(() => button.click());
  await settle();
};
const HOSTILE =
  '<script>window.ran=1</script><style>*{display:none}</style><iframe src="https://evil.test"></iframe>' +
  '<form action="https://evil.test"><input></form><img src="https://evil.test/a.png" onerror="window.ran=2">' +
  `<a href="javascript:window.ran=3" style="x" onclick="window.ran=4">linked</a><img src="data:image/png;base64,${PNG}" alt="ok">` +
  '<custom-tag>kept</custom-tag><table> <tr><td colspan="2" rowspan="0">cell</td></tr> </table><br><!-- note -->' +
  '<svg><image/><image href="../../x.png"/><image xlink:href="https://evil.test/b.png"/><script>1</script></svg>';

function assertHarmless(host: Element) {
  assert.equal(host.querySelector('script,style,iframe,form,input,object,svg'), null);
  assert.equal(host.querySelector('[href],[style],[onclick],[onerror],[srcdoc]'), null);
  for (const img of host.querySelectorAll('img')) assert.match(img.getAttribute('src')!, /^data:image\//);
  assert.equal((window as { ran?: number }).ran, undefined);
}

test('hostile HTML keeps its words and tables and nothing that runs, loads or navigates', async () => {
  const view = await render(h(SafeHtml, { html: HOSTILE }));
  assertHarmless(view.host);
  assert.equal(view.host.querySelectorAll('img').length, 1);
  assert.match(view.host.textContent!, /linked.*kept.*cell/s);
  assert.equal(view.host.querySelector('.md-table-wrap td')!.getAttribute('colspan'), '2');
  assert.equal(view.host.querySelector('td')!.getAttribute('rowspan'), null);
  assert.equal(view.host.querySelectorAll('.preview-missing-picture').length, 4);
  await view.unmount();
});

test('very deep or very long HTML is cut and says so', async () => {
  for (const html of ['<div>'.repeat(SAFE_HTML_DEPTH + 2) + 'x', '<br>'.repeat(SAFE_HTML_NODES + 1)]) {
    const view = await render(h(SafeHtml, { html }));
    assert.match(view.host.textContent!, /Part of this content is not shown\./);
    await view.unmount();
  }
});

test('a picture loads only from the file itself or from beside it', () => {
  const attached = new Map([['a b.png', 'data:image/png;base64,AA==']]);
  assert.equal(notebookPicture('attachment:a%20b.png', '/repo', attached), 'data:image/png;base64,AA==');
  assert.equal(notebookPicture('attachment:none.png', '/repo', attached), null);
  assert.equal(notebookPicture('data:image/gif;base64,AA==', null, attached), 'data:image/gif;base64,AA==');
  assert.match(notebookPicture('figs/100%.png', '/repo', attached)!, /^codex-asset:\/\/\/repo\/figs\/100/);
  for (const src of ['https://evil.test/a.png', '//evil.test/a.png', '%2F%2Fevil/a.png', '/etc/a.png', 'data:text/html,x', 'a.txt'])
    assert.equal(notebookPicture(src, '/repo', attached), null, src);
  assert.equal(notebookPicture('a.png', null, attached), null);
});

test('cells show Markdown, code and outputs; a web link opens only on a press', async () => {
  opened.length = 0;
  text = notebook([
    {
      cell_type: 'markdown',
      source:
        '## Load <script>window.ran=5</script>\n\n[site](https://a.test) [local](file:///x) ![r](https://evil.test/r.png) ![l](l.png)\n\n' +
        '| a |\n|---|\n| 1 |\n\n```python\nfenced = 1\n```\n\nand `inline`\n\n```\nplain\nblock\n```',
    },
    {
      cell_type: 'code',
      source: 'df.head()',
      execution_count: 1,
      outputs: [
        { output_type: 'execute_result', data: { 'text/html': HOSTILE } },
        { output_type: 'display_data', data: { 'image/png': PNG } },
        { output_type: 'display_data', data: { 'image/png': '!' } },
        { output_type: 'display_data', data: { 'text/markdown': '*em*' } },
        { output_type: 'display_data', data: { 'text/latex': '$x^2$' } },
        { output_type: 'display_data', data: { 'application/javascript': 'window.ran=6' } },
        { output_type: 'error', ename: 'KeyError', evalue: 'region' },
        ...Array(50).fill({ output_type: 'stream', text: 'more' }),
      ],
    },
    { cell_type: 'raw', source: 'raw words' },
    { cell_type: 'code', source: 'empty' },
  ]);
  const view = await render(h(FilePreview, { path: '/repo/a.ipynb', cwd: '/repo' }));
  await settle();
  const cells = view.host.querySelector('.nb-preview')!;
  assert.equal(cells.querySelector('script'), null);
  assert.equal((window as { ran?: number }).ran, undefined);
  assert.deepEqual(
    [...cells.querySelectorAll('img')].map((img) => img.getAttribute('src')!.slice(0, 15)),
    ['codex-asset:///', 'data:image/png;', 'data:image/png;'],
  );
  assert.deepEqual(
    [...cells.querySelectorAll('.nb-count')].map((n) => n.textContent),
    ['', '[1]', '', '[ ]'],
  );
  for (const words of ['This output needs a running notebook.', 'KeyError: region', '7 more outputs are not shown.', 'raw words'])
    assert.ok(cells.textContent!.includes(words), words);
  assert.ok(cells.querySelector('.katex'));
  assert.equal(cells.querySelector('pre[data-lang="python"]')!.textContent, 'fenced = 1');
  const link = cells.querySelector('a[role="link"]') as HTMLAnchorElement;
  assert.equal(link.getAttribute('href'), null);
  assert.equal(cells.querySelectorAll('a').length, 1);
  await act(() => link.click());
  await act(() => void link.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await act(() => void link.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true })));
  assert.deepEqual(opened, ['https://a.test', 'https://a.test']);
  // a broken picture file says so
  const local = cells.querySelector('img[alt="l"]')!;
  await act(() => void local.dispatchEvent(new window.Event('error')));
  assert.equal(cells.querySelector('img[alt="l"]'), null);
  // the source stays one press away
  await press(view.host, 'View source');
  assert.equal(view.host.querySelector('.nb-preview'), null);
  await press(view.host, 'View rendered');
  assert.ok(view.host.querySelector('.nb-preview'));
  await view.unmount();
});

test('a long notebook shows 100 cells at a time, and a large one keeps its cells', async () => {
  const cells = Array(NOTEBOOK_CELLS + 1).fill({ cell_type: 'raw', source: 'x'.repeat(5000) });
  text = notebook(cells);
  const view = await render(h(FilePreview, { path: '/repo/big.ipynb', cwd: '/repo', line: 3 }));
  await settle();
  assert.equal(view.host.querySelectorAll('.nb-cell').length, NOTEBOOK_CELLS);
  const toggle = view.host.querySelector('.file-preview-toggle') as HTMLButtonElement;
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.textContent, 'View source');
  await press(view.host, 'Show more cells');
  assert.equal(view.host.querySelectorAll('.nb-cell').length, NOTEBOOK_CELLS + 1);
  await view.unmount();
  text = 'x'.repeat(10_000_001);
  const huge = await render(h(FilePreview, { path: '/repo/huge.ipynb', cwd: '/repo' }));
  await settle();
  assert.match(huge.host.textContent!, /File is too large to preview/);
  await huge.unmount();
});

test('a half-written file keeps the last cells; an unreadable or old one offers its own program', async () => {
  opened.length = 0;
  const show = (value: string) => h(FileNotebookPreview, { path: '/repo/a.ipynb', text: value, onRetry: () => opened.push('retry') });
  const view = await render(show(notebook([])));
  assert.match(view.host.textContent!, /This notebook has no cells\./);
  await view.rerender(show(notebook([{ cell_type: 'raw', source: 'kept' }])));
  await view.rerender(show('{"cells":['));
  assert.match(view.host.textContent!, /Showing the last readable version\..*kept/s);
  await view.unmount();
  const broken = await render(show('{'));
  await press(broken.host, 'Retry');
  await press(broken.host, 'Open with default app');
  assert.deepEqual(opened, ['retry', 'file /repo/a.ipynb']);
  await broken.unmount();
  const old = await render(show('{"nbformat":3}'));
  assert.match(old.host.textContent!, /older format\. Use View source\./);
  await old.unmount();
});

test('a machine notebook renders without pictures beside it, with its source', async () => {
  const source = notebook([{ cell_type: 'markdown', source: '![l](l.png) words' }]);
  const view = await render(h(Suspense, { fallback: null }, h(RemoteNotebook, { machineId: 'm', path: '/r/a.ipynb', text: source })));
  await settle();
  assert.match(view.host.textContent!, /Picture not loaded words/);
  await press(view.host, 'View source');
  assert.equal(view.host.querySelector('.remote-source')!.textContent, source);
  await press(view.host, 'View rendered');
  assert.ok(view.host.querySelector('.nb-preview'));
  await view.unmount();
  const bad = await render(h(RemoteNotebook, { machineId: 'm', path: '/r/a.ipynb', text: '{' }));
  await settle();
  assert.doesNotMatch(bad.host.textContent!, /Open with default app/);
  await press(bad.host, 'Retry');
  assert.equal(bad.host.querySelector('.remote-source')!.textContent, '{');
  await bad.unmount();
  const cited = await render(h(RemoteNotebook, { machineId: 'm', path: '/r/a.ipynb', text: source, line: 1 }));
  assert.ok(cited.host.querySelector('.remote-source'));
  await cited.unmount();
});

test('a database and a book are read by their own views, and Retry reads again', async () => {
  for (const [path, words] of [
    ['/repo/a.db', /Could not read this database\./],
    ['/repo/a.epub', /Could not read this book\./],
    ['/repo/bad.ipynb', /Could not read this notebook\./],
  ] as const) {
    text = '{';
    const view = await render(h(FilePreview, { path, cwd: '/repo' }));
    await settle();
    assert.match(view.host.textContent!, words);
    await press(view.host, 'Retry');
    assert.match(view.host.textContent!, words);
    await view.unmount();
  }
});

test('behind a closed pane a notebook is read only where asked', async () => {
  text = notebook([]);
  for (const whileClosed of ['often', undefined] as const) {
    const view = await render(
      h(PaneClosed.Provider, { value: true }, h(FilePreview, { path: '/repo/c.ipynb', cwd: '/repo', whileClosed })),
    );
    await settle();
    assert.equal(!!view.host.querySelector('.nb-preview'), whileClosed === 'often');
    await view.unmount();
  }
});

test('Markdown too deep or long to lay out reads as text, in a cell, an output and a machine notebook', async () => {
  const deep = `${'>'.repeat(5000)} a`;
  const cells = [
    { cell_type: 'markdown', source: deep },
    { cell_type: 'markdown', source: `${'- '.repeat(5000)}a` },
    { cell_type: 'markdown', source: '*a **a '.repeat(3000) },
    { cell_type: 'markdown', source: 'long '.repeat(NOTEBOOK_MARKDOWN_CHARS) },
    { cell_type: 'code', source: 'x', outputs: [{ output_type: 'display_data', data: { 'text/markdown': deep } }] },
    { cell_type: 'markdown', source: '- a\n  - b\n\n> > quoted' },
  ];
  for (const remote of [false, true]) {
    const view = await render(h(FileNotebookPreview, { path: '/repo/a.ipynb', text: notebook(cells), onRetry: () => {}, remote }));
    await settle();
    assert.equal(view.host.querySelectorAll('.preview-notice').length, 5);
    assert.equal(view.host.querySelector('.nb-text')!.textContent, deep);
    assert.equal(view.host.querySelectorAll('.md blockquote blockquote').length, 1);
    await view.unmount();
  }
});

test('a cell that cannot be drawn shows its text, the others stay, and a rewrite tries again', async () => {
  const logged = mock.method(console, 'error', () => {});
  const at = (source: string) =>
    h(FileNotebookPreview, {
      path: '/repo/a.ipynb',
      text: notebook([
        { cell_type: 'code', source },
        { cell_type: 'raw', source: 'still here' },
      ]),
      onRetry: () => {},
    });
  const view = await render(at('BOOM'));
  await settle();
  assert.match(view.host.textContent!, /This cell can’t be shown\. Showing its text\.BOOM.*still here/s);
  await view.rerender(at('fine'));
  await settle();
  assert.doesNotMatch(view.host.textContent!, /can’t be shown/);
  assert.match(view.host.textContent!, /fine/);
  await view.unmount();
  logged.mock.restore();
});

test('an HTML output that comes to nothing gives way to the next type, and one past the text limit is cut and says so', async () => {
  const table = `<style>${'.c{color:red}'.repeat(3000)}</style><table><tr><td>styled</td></tr></table>`;
  const outputs = [
    { 'text/html': table, 'text/plain': 'not used' },
    { 'text/html': '<div><script>plot()</script></div>', 'text/plain': 'the figure' },
    { 'text/html': '<div></div><script>plot()</script>', 'application/vnd.plotly.v1+json': {} },
    { 'application/vnd.plotly.v1+json': {} },
    { 'text/html': '<div><style>a{}</style></div>' },
    { 'text/html': `<p>${'w'.repeat(NOTEBOOK_OUTPUT_CHARS + 5)}</p><p>gone</p>` },
    { 'text/html': `<img src="data:image/png;base64,${'A'.repeat(40_000)}">` },
    { 'text/html': 'x'.repeat(NOTEBOOK_HTML_CHARS + 1) },
    { 'text/html': 'x'.repeat(NOTEBOOK_HTML_CHARS + 1), 'text/plain': 'instead' },
  ].map((data) => ({ output_type: 'display_data', data }));
  const view = await render(
    h(FileNotebookPreview, {
      path: '/repo/a.ipynb',
      text: notebook([{ cell_type: 'code', source: 'x', outputs }]),
      onRetry: () => {},
    }),
  );
  await settle();
  const got = [...view.host.querySelectorAll('.nb-output')];
  assert.equal(got[0].querySelector('td')!.textContent, 'styled');
  assert.equal(got[1].textContent, 'the figure');
  assert.equal(got[2].textContent, 'This output needs a running notebook.');
  assert.equal(got[3].textContent, 'This output needs a running notebook.');
  assert.equal(got[4].textContent, '');
  assert.equal(got[5].querySelector('p')!.textContent!.length, NOTEBOOK_OUTPUT_CHARS);
  assert.match(got[5].textContent!, /Part of this content is not shown\.$/);
  assert.ok(got[6].querySelector('img'));
  assert.equal(got[7].textContent, 'This output is too large to show.');
  assert.equal(got[8].textContent, 'instead');
  await view.unmount();
});

test('a drawing’s pictures count toward what is drawn', async () => {
  const view = await render(h(SafeHtml, { html: `<svg>${'<image/>'.repeat(SAFE_HTML_NODES + 50)}</svg>` }));
  assert.ok(view.host.querySelectorAll('.preview-missing-picture').length < SAFE_HTML_NODES);
  assert.match(view.host.textContent!, /Part of this content is not shown/);
  await view.unmount();
});

test('a large notebook’s failures do not point at View source, which is off for it', async () => {
  const pad = 'x'.repeat(400_001);
  for (const [text, words] of [
    [JSON.stringify({ nbformat: 3, pad }), 'This notebook uses an older format.'],
    [pad, 'Could not read this notebook.'],
  ]) {
    for (const remote of [false, true]) {
      const view = await render(h(FileNotebookPreview, { path: '/repo/a.ipynb', text, onRetry: () => {}, remote }));
      assert.equal(view.host.querySelector('[role="alert"]')!.textContent, remote ? `${words} Use View source.` : words);
      await view.unmount();
    }
  }
});

test('a link to a line of an open machine notebook switches to its source', async () => {
  const source = notebook([{ cell_type: 'raw', source: 'cell words' }]);
  const at = (line?: number) =>
    h(Suspense, { fallback: null }, h(RemoteNotebook, { machineId: 'm', path: '/r/a.ipynb', text: source, line }));
  const view = await render(at());
  await settle();
  await view.rerender(at(42));
  await settle();
  assert.ok(view.host.querySelector('.remote-source'));
  await press(view.host, 'View rendered');
  await view.rerender(at(42));
  assert.ok(view.host.querySelector('.nb-preview'));
  await view.rerender(at());
  await view.rerender(at(7));
  assert.ok(view.host.querySelector('.remote-source'));
  await view.unmount();
});

test('a Markdown file still switches between its rendering and its source', async () => {
  text = '# words';
  const view = await render(h(FilePreview, { path: '/repo/a.md', cwd: '/repo' }));
  await settle();
  assert.ok(view.host.querySelector('.file-markdown-preview'));
  await press(view.host, 'View source');
  assert.equal(view.host.querySelector('.file-markdown-preview'), null);
  await press(view.host, 'View rendered');
  assert.ok(view.host.querySelector('.file-markdown-preview'));
  await view.unmount();
});
