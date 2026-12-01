// The whole lines of a Claude Code transcript for `host.native.read` (#5576, Phase 4, slice 5): a plain file only, bounded per read, over-long lines skipped unread (and still skipped across reads), a torn last line left for later, a place the file never gave refused. Temp fixtures only: nothing here reads the real ~/.claude.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { transcriptLines, READ_MAX, LINE_MAX } = require('../electron/harness/claude/nativeLines.cjs');
const { createClaudeNativeSessions } = require('../electron/harness/claude/nativeSessions.cjs');

let root: string;
let before: string | undefined;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-lines-')));
  before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
});
afterEach(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
  fs.rmSync(root, { recursive: true, force: true });
});
const file = (content: string | Buffer, name = 't.jsonl') => {
  const f = path.join(root, name);
  fs.writeFileSync(f, content);
  return f;
};
const all = async (f: string, o: object = {}) => {
  const out: any[] = [];
  for await (const l of transcriptLines(f, o)) out.push(l);
  return out;
};

test('it gives whole lines with their places, and leaves a last line not yet ended', async () => {
  assert.ok(READ_MAX > LINE_MAX, 'one read always gets past a line it may keep');
  const f = file('{"a":1}\n\n{"b":2}\n{"torn":');
  const lines = await all(f);
  assert.deepEqual(lines, [
    { at: 0, end: 8, text: '{"a":1}' },
    { at: 8, end: 9, text: '' },
    { at: 9, end: 17, text: '{"b":2}' },
  ]);
  assert.deepEqual(await all(f, { from: 9 }), [{ at: 9, end: 17, text: '{"b":2}' }], 'a later place reads from there');
  assert.deepEqual(await all(f, { from: 17 }), [], 'the torn line is not given until it ends');
  fs.appendFileSync(f, '"x"}\n');
  assert.deepEqual(await all(f, { from: 17 }), [{ at: 17, end: 30, text: '{"torn":"x"}' }]);
  assert.deepEqual(await all(file('')), []);
});

test('a line over its cap is skipped unread, across the pieces it is read in', async () => {
  const big = 'x'.repeat(200);
  const f = file(`${big}\nshort\n${'y'.repeat(50)}\n`);
  const lines = await all(f, { lineMax: 100 });
  assert.deepEqual(lines, [
    { at: 0, end: 201, text: null },
    { at: 201, end: 207, text: 'short' },
    { at: 207, end: 258, text: 'y'.repeat(50) },
  ]);
  // over its cap within one piece read of the disk, as well as across pieces
  const huge = file(`${'z'.repeat(70 * 1024)}\nok\n`, 'h.jsonl');
  assert.deepEqual(
    (await all(huge, { lineMax: 66 * 1024 })).map((l) => l.text),
    [null, 'ok'],
  );
});

test('a read ends at its byte budget; one cut inside a skipped line says so, and the next goes on skipping it', async () => {
  const f = file(`a\n${'x'.repeat(300)}\nb\n`);
  // the budget ends inside the long line: the part gone through is skipped, marked cut
  const first = await all(f, { maxBytes: 100, lineMax: 50 });
  assert.deepEqual(first, [
    { at: 0, end: 2, text: 'a' },
    { at: 2, end: 100, text: null, cut: true },
  ]);
  const second = await all(f, { from: 100, inLine: true, maxBytes: 100, lineMax: 50 });
  assert.deepEqual(second, [{ at: 100, end: 200, text: null, cut: true }]);
  const third = await all(f, { from: 200, inLine: true, maxBytes: 200, lineMax: 50 });
  assert.deepEqual(third, [
    { at: 200, end: 303, text: null },
    { at: 303, end: 305, text: 'b' },
  ]);
  // a budget that ends inside a line it may keep gives nothing of it, and says more may follow from that line: the next read starts there
  assert.deepEqual(await all(file('abc\ndefgh\n', 'k.jsonl'), { maxBytes: 6 }), [
    { at: 0, end: 4, text: 'abc' },
    { at: 4, end: 4, text: null, more: true },
  ]);
  // a budget that ends at the end of the file says nothing more: the file is read through
  assert.deepEqual(await all(file('abc\n', 'e.jsonl'), { maxBytes: 6 }), [{ at: 0, end: 4, text: 'abc' }]);
  // a skipped line still being written at the end of the file is left for later too
  assert.deepEqual(await all(file(`a\n${'q'.repeat(80)}`, 'w.jsonl'), { lineMax: 10 }), [{ at: 0, end: 2, text: 'a' }]);
});

test('a place past the end or inside a line is not one the file gave', async () => {
  const f = file('{"a":1}\n{"b":2}\n');
  await assert.rejects(all(f, { from: 99 }), { code: 'bad_cursor' });
  await assert.rejects(all(f, { from: 3 }), { code: 'bad_cursor' });
  assert.deepEqual(
    (await all(f, { from: 3, inLine: true })).map((l) => l.text),
    [null, `{"b":2}`],
    'a read that goes on skipping a line starts inside it',
  );
});

test('a link is never followed and anything but a plain file is not read', async () => {
  const real = file('{"a":1}\n', 'real.jsonl');
  const link = path.join(root, 'link.jsonl');
  fs.symlinkSync(real, link);
  await assert.rejects(all(link), { code: 'ELOOP' });
  const dir = path.join(root, 'dir.jsonl');
  fs.mkdirSync(dir);
  await assert.rejects(all(dir), { code: 'ENOTFILE' });
  await assert.rejects(all(path.join(root, 'none.jsonl')), { code: 'ENOENT' });
  // stopping early closes the file
  let closed = 0;
  const open = async (...a: any[]) => {
    const fh = await fs.promises.open(...(a as [string, number]));
    const close = fh.close.bind(fh);
    fh.close = async () => (closed++, close());
    return fh;
  };
  for await (const _ of transcriptLines(file('a\nb\n', 'c.jsonl'), { open })) break;
  assert.equal(closed, 1);
});

test('the adapter reads only the transcript its last scan found: one it did not find, or deleted since, is gone', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const dir = path.join(root, 'projects', '-work-app');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), '{"type":"user"}\n');
  const cap = createClaudeNativeSessions({ alive: () => false });
  assert.throws(() => cap.lines(id, {}), { code: 'ENOENT' }, 'before any scan nothing is known');
  await cap.list();
  const got: any[] = [];
  for await (const l of cap.lines(id, { from: 0 })) got.push(l.text);
  assert.deepEqual(got, ['{"type":"user"}']);
  fs.rmSync(path.join(dir, `${id}.jsonl`));
  await assert.rejects(
    (async () => {
      for await (const _ of cap.lines(id)) void _;
    })(),
    { code: 'ENOENT' },
  );
});

test('a read told to stop reads no more of the file and fails', async () => {
  const f = file('a\nb\n');
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(all(f, { signal: stop.signal }), { name: 'AbortError' });
  assert.equal((await all(f, { signal: new AbortController().signal })).length, 2);
});
