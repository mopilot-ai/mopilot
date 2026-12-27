// SQLite previews: what is run and quoted, every failure in words, the WAL retry, and the real program where it exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readDatabase } = require('../electron/platform/sqlitePreview.cjs');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-preview-'));
const fake = (name: string, mode = 1) => {
  const file = path.join(folder, name);
  const bytes = Buffer.alloc(100);
  bytes.write('SQLite format 3\0', 'latin1');
  bytes[18] = bytes[19] = mode;
  fs.writeFileSync(file, bytes);
  return file;
};
type Failure = { code?: string; killed?: boolean };
type Answer = object[] | { fail: Failure; stderr?: string };
function runner(answer: (sql: string, target: string) => Answer) {
  const calls: string[][] = [];
  const run = (bin: string, args: string[], options: object, done: (e: unknown, out: string, err: string) => void) => {
    calls.push([bin, ...args]);
    assert.equal((options as { killSignal: string }).killSignal, 'SIGKILL');
    const said = answer(args.at(-1)!, args.at(-2)!);
    if (Array.isArray(said)) done(null, said.length ? JSON.stringify(said) : '', '');
    else done(said.fail, '', said.stderr ?? '');
  };
  return { run, calls };
}
const answers = (tables: string[], columns: string[], rows: object[]) => (sql: string) =>
  sql.includes('pragma_table_list')
    ? tables.map((name) => ({ name }))
    : sql.includes('pragma_table_xinfo')
      ? columns.map((name) => ({ name }))
      : sql.includes('count(*)')
        ? [{ n: 250 }]
        : rows;

test('only a listed table is queried, with names quoted, and names with NUL are skipped', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ c0: String(i), c1: null }));
  const fakeRun = runner(answers(['a"b\'c', 'z', 'n\0ul'], ['id', 'we"ird', 'x\0'], rows));
  const file = fake('q.db');
  const page = await readDatabase(file, { table: 'a"b\'c', offset: 100 }, fakeRun);
  assert.deepEqual(page.tables, ['a"b\'c', 'z']);
  assert.deepEqual(page.columns, ['id', 'we"ird']);
  assert.equal(page.rows.length, 100);
  assert.deepEqual(page.rows[0], ['0', null]);
  assert.deepEqual([page.offset, page.total, page.more], [100, 250, true]);
  const [bin, ...args] = fakeRun.calls[0];
  assert.equal(bin, '/usr/bin/sqlite3');
  assert.deepEqual(args.slice(0, -2), ['-batch', '-init', '/dev/null', '-readonly', '-safe', '-json', '-cmd', '.timeout 1500']);
  assert.match(fakeRun.calls[1].at(-1)!, /pragma_table_xinfo\('a"b''c','main'\)/);
  assert.match(fakeRun.calls[2].at(-1)!, /typeof\("we""ird"\).* FROM main\."a""b'c" LIMIT 101 OFFSET 100$/);
  // a table that is gone, or an offset that is not a number, starts at the first page of the first table
  const other = await readDatabase(file, { table: 'dropped', offset: 100 }, fakeRun);
  assert.deepEqual([other.table, other.offset], ['a"b\'c', 0]);
  assert.equal((await readDatabase(file, { table: 'z', offset: -1 }, fakeRun)).offset, 0);
  assert.equal((await readDatabase(file, undefined, fakeRun)).table, 'a"b\'c');
});

test('a page past the end goes back to the first, no output is no rows, and the total is optional', async () => {
  const base = answers(['t'], ['id'], []);
  const fakeRun = runner((sql) => (sql.includes('count(*)') ? { fail: { killed: true } } : base(sql)));
  const page = await readDatabase(fake('p.db'), { table: 't', offset: 300 }, fakeRun);
  assert.deepEqual([page.offset, page.rows, page.total, page.more, page.error], [0, [], null, false, undefined]);
  assert.deepEqual(
    (
      await readDatabase(
        fake('e.db'),
        undefined,
        runner(() => []),
      )
    ).table,
    null,
  );
});

test('each failure is said in words', async () => {
  const cases: [Failure, string, string, boolean][] = [
    [{ code: 'ENOENT' }, '', 'SQLite is missing on this computer.', false],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, '', 'This table is too large to preview.', false],
    [{ killed: true }, '', 'This table takes too long to read.', true],
    [{}, 'Error: database is locked (5)', 'The database is in use by another program.', true],
    [{}, 'attempt to write a readonly database', 'A write to this database wasn’t finished. Open it in its app.', false],
    [{}, 'file is not a database', 'This file isn’t a SQLite database, or it is encrypted.', false],
    [{}, 'no such module: x', 'Could not read this database.', true],
    [{}, 'unable to open database file', 'Could not read this database.', true],
  ];
  const file = fake('f.db');
  for (const [fail, stderr, message, retry] of cases) {
    const page = await readDatabase(
      file,
      undefined,
      runner(() => ({ fail, stderr })),
    );
    assert.deepEqual(page.error, { message, retry });
  }
  // a failing table keeps the list, so another can be picked
  const base = answers(['t', 'u'], ['id'], []);
  const page = await readDatabase(
    file,
    undefined,
    runner((sql) => (sql.includes('xinfo') ? { fail: {} } : base(sql))),
  );
  assert.deepEqual([page.tables, page.table, page.error.retry], [['t', 'u'], 't', true]);
});

test('a WAL database without its log is read as unchanging, and never with a log beside it', async () => {
  const closed = { fail: {}, stderr: 'Error: unable to open database file (14)' };
  const file = fake('w#?.db', 2);
  const fakeRun = runner((_sql, target) => (target.includes('immutable=1') ? [] : closed));
  assert.equal((await readDatabase(file, undefined, fakeRun)).error, undefined);
  assert.match(fakeRun.calls[1].at(-2)!, /^file:.*w%23%3F\.db\?immutable=1$/);
  const always = runner(() => closed);
  assert.ok((await readDatabase(file, undefined, always)).error);
  assert.equal(always.calls.length, 2);
  fs.writeFileSync(`${file}-wal`, 'x');
  const logged = runner(() => closed);
  assert.ok((await readDatabase(file, undefined, logged)).error);
  assert.equal(logged.calls.length, 1);
});

test('a file that is not a database, and a path that is not one, never run anything', async () => {
  const never = runner(() => assert.fail('ran'));
  const text = path.join(folder, 'text.db');
  fs.writeFileSync(text, 'hello');
  fs.mkdirSync(path.join(folder, 'dir.db'), { recursive: true });
  for (const file of [text, path.join(folder, 'dir.db')])
    assert.match((await readDatabase(file, undefined, never)).error.message, /isn’t a SQLite database/);
  for (const file of ['relative.db', path.join(folder, 'a.txt'), 3])
    await assert.rejects(readDatabase(file, undefined, never), /Choose a local database/);
});

test('the real sqlite3 reads tables, blobs, NULL and a closed WAL database', {
  skip: !fs.existsSync('/usr/bin/sqlite3') && !process.env.CI,
}, async () => {
  const file = path.join(folder, 'real.sqlite');
  execFileSync('/usr/bin/sqlite3', [
    file,
    `PRAGMA journal_mode=WAL; CREATE TABLE "od""d"(id INTEGER PRIMARY KEY, b BLOB, t TEXT, g TEXT GENERATED ALWAYS AS (t||'!') VIRTUAL);
     INSERT INTO "od""d"(b,t) VALUES (x'0102', 'hi'), (NULL, NULL); CREATE VIEW v AS SELECT t FROM "od""d";`,
  ]);
  fs.rmSync(`${file}-wal`, { force: true });
  fs.rmSync(`${file}-shm`, { force: true });
  const page = await readDatabase(file, undefined);
  assert.equal(page.error, undefined);
  assert.deepEqual(page.tables, ['od"d', 'v']);
  assert.deepEqual(page.columns, ['id', 'b', 't', 'g']);
  assert.deepEqual(page.rows, [
    ['1', 'BLOB (2 bytes)', 'hi', 'hi!'],
    ['2', null, null, null],
  ]);
  assert.equal(page.total, 2);
  assert.deepEqual((await readDatabase(file, { table: 'v', offset: 0 })).columns, ['t']);
});
