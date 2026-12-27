// The database and converted-document views: only the newest request paints, and links are gone from documents.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { deferred } from './support/async-scenarios.ts';
import { installNativeStub } from './support/ports/native.ts';

type Ask = { table: string | null; offset: number };
const asks: Ask[] = [];
let answer = async (_ask: Ask): Promise<any> => page({});
const opened: string[] = [];
installNativeStub({
  fs: {
    readDatabase: (_p: string, ask: Ask) => {
      asks.push(ask);
      return answer(ask);
    },
    readPreview: async () => ({
      kind: 'html',
      html: '<html><head><meta http-equiv="refresh" content="0;url=https://evil.test"><base href="https://evil.test"><style>p{color:red}</style></head><body><p>Words <a href="https://evil.test">linked</a></p><svg><a xlink:href="x">s</a></svg></body></html>',
    }),
  },
});
mock.module('../src/session/open.ts', { namedExports: { openFile: (p: string) => opened.push(p) } });
const { createElement: h, act } = await import('react');
const { FileDatabasePreview } = await import('../src/components/panels/FileDatabasePreview.tsx');
const { FileDocumentPreview } = await import('../src/components/panels/FileDocumentPreview.tsx');

function page(over: object) {
  return {
    tables: ['users', 'logs'],
    table: 'users',
    columns: ['id', 'gone'],
    rows: [['1', null]],
    offset: 0,
    total: 2340,
    more: true,
    ...over,
  };
}
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
const view = (revision?: string) => h(FileDatabasePreview, { path: '/repo/a.db', revision, text: null, onRetry: () => {} });
const button = (host: Element, name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const press = async (host: Element, name: string) => {
  await act(() => button(host, name).click());
  await settle();
};
const pick = async (host: Element, value: string) => {
  const select = host.querySelector('select')!;
  await act(() => {
    select.value = value;
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
};

test('pages and tables are asked for, and the range, headers and NULL are shown', async () => {
  asks.length = 0;
  answer = async (ask) => page({ offset: ask.offset, table: ask.table ?? 'users' });
  const shown = await render(view());
  await settle();
  assert.match(shown.host.textContent!, /Rows 1–1 of 2,340/);
  assert.deepEqual(
    [...shown.host.querySelectorAll('thead th')].map((c) => c.textContent),
    ['id', 'gone'],
  );
  assert.equal(shown.host.querySelector('.preview-null')!.textContent, 'NULL');
  assert.equal(button(shown.host, 'Previous').disabled, true);
  await press(shown.host, 'Next');
  assert.deepEqual(asks.at(-1), { table: 'users', offset: 100 });
  assert.equal(shown.host.querySelector('tbody th')!.textContent, '101');
  // a new revision reads the same place again
  await shown.rerender(view('2'));
  await settle();
  assert.deepEqual(asks.at(-1), { table: 'users', offset: 100 });
  await press(shown.host, 'Previous');
  assert.deepEqual(asks.at(-1), { table: 'users', offset: 0 });
  await pick(shown.host, 'logs');
  await settle();
  assert.deepEqual(asks.at(-1), { table: 'logs', offset: 0 });
  await shown.unmount();
});

test('buttons are off while a read runs, and a late result never paints over a newer one', async () => {
  answer = async () => page({});
  const shown = await render(view());
  await settle();
  const slow = deferred<any>();
  answer = () => slow.promise;
  await shown.rerender(view('2'));
  assert.equal(button(shown.host, 'Next').disabled, true);
  assert.equal(shown.host.querySelector('select')!.disabled, true);
  answer = async () => page({ rows: [['new', null]] });
  await shown.rerender(view('3'));
  await settle();
  await act(async () => slow.resolve(page({ rows: [['old', null]] })));
  assert.match(shown.host.textContent!, /new/);
  assert.doesNotMatch(shown.host.textContent!, /old/);
  await shown.unmount();
});

test('empty, missing and failing databases say so, with the file’s own program', async () => {
  opened.length = 0;
  answer = async () => page({ tables: [], table: null });
  const empty = await render(view());
  await settle();
  assert.match(empty.host.textContent!, /No tables in this database\./);
  await empty.unmount();
  answer = async () => page({ rows: [], total: null });
  const bare = await render(view());
  await settle();
  assert.match(bare.host.textContent!, /This table is empty\./);
  await bare.unmount();
  answer = async () => page({ total: null });
  const uncounted = await render(view());
  await settle();
  assert.equal(uncounted.host.querySelector('[role="status"]')!.textContent, 'Rows 1–1');
  await uncounted.unmount();
  answer = async () => page({ tables: [], table: null, error: { message: 'The database is in use by another program.', retry: true } });
  const busy = await render(view());
  await settle();
  asks.length = 0;
  await press(busy.host, 'Retry');
  assert.equal(asks.length, 1);
  await press(busy.host, 'Open with default app');
  assert.deepEqual(opened, ['/repo/a.db']);
  await busy.unmount();
  answer = async () => page({ tables: [], table: null, error: { message: 'SQLite is missing on this computer.', retry: false } });
  const missing = await render(view());
  await settle();
  assert.equal(button(missing.host, 'Retry'), undefined);
  await missing.unmount();
  for (const retry of [true, false]) {
    answer = async () => page({ error: { message: 'This table takes too long to read.', retry } });
    const slow = await render(view());
    await settle();
    assert.equal(!!button(slow.host, 'Retry'), retry);
    assert.ok(slow.host.querySelector('select'));
    if (retry) await press(slow.host, 'Retry');
    await slow.unmount();
  }
  answer = () => Promise.reject(new Error('gone'));
  const failed = await render(view());
  await settle();
  assert.match(failed.host.textContent!, /Could not read this database\./);
  await press(failed.host, 'Retry');
  await failed.unmount();
});

test('a converted document is shown under its notice with no link or redirect left', async () => {
  const shown = await render(h(FileDocumentPreview, { path: '/repo/a.rtf', onRetry: () => {}, onReady: () => {}, onFailure: () => {} }));
  await settle();
  assert.match(shown.host.textContent!, /Text preview\. Pictures and page layout may differ\./);
  const frame = shown.host.querySelector('section iframe')!;
  assert.equal(frame.getAttribute('sandbox'), '');
  const doc = frame.getAttribute('srcdoc')!;
  assert.match(doc, /Words/);
  assert.match(doc, /color:red/);
  assert.doesNotMatch(doc, /evil\.test|href|refresh/);
  await shown.unmount();
});

test('a re-read asks for the table and page on screen, not for whichever is first by then', async () => {
  asks.length = 0;
  let tables = ['users'];
  let rows = 250;
  answer = async (ask) => {
    const table = tables.includes(ask.table!) ? ask.table! : tables[0];
    const offset = table === ask.table && ask.offset < rows ? ask.offset : 0;
    return page({ tables, table, offset });
  };
  const shown = await render(view('1'));
  await settle();
  tables = ['audit', 'users'];
  await shown.rerender(view('2'));
  await settle();
  assert.deepEqual(asks.at(-1), { table: 'users', offset: 0 });
  await press(shown.host, 'Next');
  await press(shown.host, 'Next');
  // the rows of that page are gone: page 1 is shown, and stays the place when they come back
  rows = 50;
  await shown.rerender(view('3'));
  await settle();
  rows = 250;
  await shown.rerender(view('4'));
  await settle();
  assert.deepEqual(asks.at(-1), { table: 'users', offset: 0 });
  await shown.unmount();
});
