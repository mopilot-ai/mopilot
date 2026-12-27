// A Claude Code transcript that was only appended to is read on from its last whole line (electron/ledger transcriptRead.cjs);
// anything else is read whole, and a message still being written counts once with its final numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { T0, fresh, iso, on, rec, roots, storedFiles, tmp } from './support/ledgerImportKit.ts';

const require = createRequire(import.meta.url);
const port = require('node:fs');
const { fileLines } = require('../electron/ledger/backfill.cjs');

/** The bytes the import streams from `file` while `run` goes. */
async function streamed(t: any, file: string, run: () => Promise<unknown>) {
  let bytes = 0;
  const real = port.createReadStream;
  const mock = t.mock.method(port, 'createReadStream', (f: string, o?: { start?: number }) => {
    if (f === file) bytes += fs.statSync(f).size - (o?.start ?? 0);
    return real(f, o);
  });
  await run();
  mock.mock.restore();
  return bytes;
}

const big = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => rec(`m${from + i}`, iso(T0 + from + i), { in: 1, out: 1 })).join('');
/** What the store holds of one transcript, as [id, output]. */
const held = (dir: string, file: string) => storedFiles(dir)[file].requests.map((r: any[]) => [r[0], r[5]]);

async function imported(text: string) {
  const dir = tmp();
  const root = tmp();
  const file = path.join(root, 's1.jsonl');
  fs.writeFileSync(file, text);
  await fresh(dir).importOutside(roots(root), on);
  const again = () => fresh(dir).importOutside(roots(root), on);
  return { dir, root, file, again };
}

/** What a whole read of the file as it is now holds. */
async function whole(file: string) {
  const { dir, root } = { dir: tmp(), root: path.dirname(file) };
  await fresh(dir).importOutside(roots(root), on);
  return held(dir, file);
}

test('an appended transcript is read on from its last whole line, not whole again', async (t) => {
  const { dir, file, again } = await imported(big(0, 2000));
  const size = fs.statSync(file).size;
  const more = big(2000, 3);
  fs.appendFileSync(file, more);
  const bytes = await streamed(t, file, again);
  assert.equal(bytes, more.length);
  assert.ok(size > 100 * more.length);
  assert.deepEqual(held(dir, file), await whole(file));
  assert.equal(held(dir, file).length, 2003);
});

test('a message still being written is counted once, with its final numbers', async () => {
  const half = rec('live', iso(T0), { out: 900 });
  const { dir, file, again } = await imported(`${big(0, 3)}${rec('live', iso(T0), { out: 5 })}${half.slice(0, 40)}`);
  assert.deepEqual(held(dir, file).at(-1), ['live', 5]);
  fs.appendFileSync(file, half.slice(40));
  await again();
  assert.deepEqual(
    held(dir, file).filter((r: any[]) => r[0] === 'live'),
    [['live', 900]],
  );
  assert.deepEqual(held(dir, file), await whole(file));
});

test('a transcript rewritten, replaced, cut or edited is read whole', async (t) => {
  const cases: [string, (file: string, text: string) => void][] = [
    ['the start changed', (f, text) => fs.writeFileSync(f, `${text.replace('"m0"', '"z0"')}${big(900, 1)}`)],
    ['the end before the place changed', (f, text) => fs.writeFileSync(f, `${text.replace('"m199"', '"z199"')}${big(900, 1)}`)],
    [
      'another file in its place',
      (f, text) => {
        fs.writeFileSync(`${f}.new`, `${text}${big(900, 1)}`);
        fs.renameSync(`${f}.new`, f);
      },
    ],
    ['cut short', (f) => fs.writeFileSync(f, big(0, 2))],
  ];
  for (const [what, change] of cases) {
    const text = big(0, 200);
    const { dir, file, again } = await imported(text);
    change(file, text);
    const size = fs.statSync(file).size;
    const bytes = await streamed(t, file, again);
    assert.equal(bytes, size, what);
    assert.deepEqual(held(dir, file), await whole(file), what);
  }
});

test('a transcript with no whole line yet is read from its start once it has one', async () => {
  const line = rec('a', iso(T0));
  const { dir, file, again } = await imported(line.slice(0, 20));
  fs.appendFileSync(file, line.slice(20));
  await again();
  assert.equal(held(dir, file).length, 1);
});

test('a stored place that is not whole is none', async (t) => {
  const { dir, file, again } = await imported(big(0, 5));
  const piece = fs.readdirSync(path.join(dir, 'imported')).find((n) => n !== 'manifest.json') as string;
  const at = path.join(dir, 'imported', piece);
  const stored = JSON.parse(fs.readFileSync(at, 'utf8'));
  stored.files[file].at = { end: 'x' };
  fs.writeFileSync(at, JSON.stringify(stored));
  fs.appendFileSync(file, big(5, 1));
  assert.equal(await streamed(t, file, again), fs.statSync(file).size);
  assert.equal(held(dir, file).length, 6);
});

test('the lines say where the last whole one ends', async () => {
  const file = path.join(tmp(), 'x');
  fs.writeFileSync(file, 'a\nbb\ncc');
  const mark = { end: -1 };
  const lines: string[] = [];
  for await (const l of fileLines(file, undefined, { start: 2, mark })) lines.push(l);
  assert.deepEqual(lines, ['bb']);
  assert.equal(mark.end, 5);
});
