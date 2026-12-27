// What can go wrong with the imported usage's pieces (electron/ledger importStore.cjs): a part that cannot be read or is gone is
// put aside and said, a newer MoPilot's is left alone, and a single-file store an older MoPilot wrote beside them is merged in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL,
  ImportUnreadable,
  T0,
  fresh,
  iso,
  none,
  on,
  rec,
  roots,
  storedFiles,
  tmp,
  total,
  transcripts,
} from './support/ledgerImportKit.ts';

const manifestOf = (dir: string) => path.join(dir, 'imported', 'manifest.json');
const piecesOf = (dir: string) =>
  fs
    .readdirSync(path.join(dir, 'imported'))
    .filter((n) => n !== 'manifest.json')
    .map((n) => path.join(dir, 'imported', n));
const asides = (dir: string) => fs.readdirSync(dir).filter((n) => n.startsWith('imported.unreadable-'));
const quiet = async <T>(t: any, fn: () => Promise<T>) => {
  t.mock.method(console, 'debug', () => {});
  return fn();
};

async function stored(files = 4) {
  const dir = tmp();
  const root = tmp();
  const list = transcripts(root, files, 3);
  await fresh(dir).importOutside(roots(root), on);
  return { dir, root, list };
}

test('a part that is not readable is put aside whole, its transcripts read again, and said until then', async (t) => {
  for (const text of ['{', 'null', '{"v":2}', '{"v":3}', '{"v":3,"files":{"x":{"stamp":1}}}']) {
    const { dir, root } = await stored();
    const piece = piecesOf(dir)[0];
    fs.writeFileSync(piece, text);
    const imp = fresh(dir);
    await assert.rejects(imp.rows(ALL, none()), ImportUnreadable, text);
    await quiet(t, () => imp.importOutside(roots(root), on));
    assert.equal(asides(dir).length, 1, text);
    assert.equal(fs.readFileSync(path.join(dir, asides(dir)[0]), 'utf8'), text, 'kept as it was');
    assert.equal(total(await imp.rows(ALL, none())), 12, 'read again from the transcripts');
    assert.ok(await imp.setAside());
  }
});

test('a part that is gone is said too, and a manifest that cannot be read is put aside without losing a part', async (t) => {
  const { dir, root } = await stored();
  fs.rmSync(piecesOf(dir)[0]);
  await assert.rejects(fresh(dir).union(), ImportUnreadable);
  await quiet(t, () => fresh(dir).importOutside(roots(root), on));
  assert.equal(asides(dir).length, 1);
  assert.equal(total(await fresh(dir).rows(ALL, none())), 12);
  for (const text of ['{', '{"v":3,"complete":1,"pieces":{}}', '{"v":3,"complete":true,"pieces":{"00.json":{}}}']) {
    const s = await stored();
    fs.writeFileSync(manifestOf(s.dir), text);
    fs.rmSync(s.list[0]);
    await quiet(t, () => fresh(s.dir).importOutside(roots(s.root), on));
    assert.equal(asides(s.dir).length, 1, text);
    assert.equal(total(await fresh(s.dir).rows(ALL, none())), 12, 'the one Claude Code deleted is still there');
  }
});

test('what a newer MoPilot wrote is never put aside, and a part or folder that cannot be opened is left as it is', async () => {
  const { dir, root } = await stored();
  const piece = piecesOf(dir)[0];
  const text = '{"v":9}';
  fs.writeFileSync(piece, text);
  await assert.rejects(fresh(dir).importOutside(roots(root), on), /newer MoPilot/);
  assert.equal(fs.readFileSync(piece, 'utf8'), text);
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  const closed = fresh(dir, {
    fsp: {
      ...fs.promises,
      readFile: (f: string, e: BufferEncoding) => (f === piece ? Promise.reject(denied) : fs.promises.readFile(f, e)),
    },
  });
  await assert.rejects(closed.union(), ImportUnreadable);
  await assert.rejects(closed.importOutside(roots(root), on), ImportUnreadable);
  await assert.rejects(fresh(dir, { fsp: { ...fs.promises, readdir: () => Promise.reject(denied) } }).union(), /denied/);
  assert.equal(asides(dir).length, 0);
  fs.writeFileSync(piece, '{');
  const stuck = fresh(dir);
  stuck.rename = () => Promise.reject(denied);
  await assert.rejects(stuck.importOutside(roots(root), on), /denied/);
  assert.equal(fs.readFileSync(piece, 'utf8'), '{', 'not written over');
});

test('a single-file store an older MoPilot wrote beside the parts is merged in, the later read of a transcript winning', async () => {
  const { dir, list } = await stored(2);
  const before = storedFiles(dir);
  const [newer, older] = list;
  const at = (file: string) => Number(before[file].stamp.split(':')[1]);
  const one = (id: string, stamp: string) => ({ stamp, requests: [[id, 's', iso(T0), null, 1, 1, 0, 0]] });
  const files = {
    [newer]: one('newer', `9:${at(newer) + 1000}`),
    [older]: one('older', `9:${at(older) - 1000}`),
    '/elsewhere/gone.jsonl': one('elsewhere', '9:1'),
  };
  fs.writeFileSync(path.join(dir, 'imported.json'), JSON.stringify({ v: 2, files }));
  const imp = fresh(dir);
  await imp.union();
  const after = storedFiles(dir);
  assert.equal(after[newer].requests[0][0], 'newer');
  assert.deepEqual(after[older], before[older]);
  assert.equal(after['/elsewhere/gone.jsonl'].requests[0][0], 'elsewhere');
  assert.equal(fs.existsSync(path.join(dir, 'imported.json')), false);
  assert.equal(fs.readdirSync(dir).filter((n) => n.startsWith('imported.before-pieces-')).length, 1);
});

test('a single-file store that goes as it is read is none', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'imported.json'), '{"v":2,"files":{}}');
  const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
  const imp = fresh(dir, {
    fsp: {
      ...fs.promises,
      readFile: (f: string, e: BufferEncoding) => (f.endsWith('imported.json') ? Promise.reject(gone) : fs.promises.readFile(f, e)),
    },
  });
  assert.equal((await imp.union()).days.size, 0);
});

test('two questions at once build the days once, and a long history lets other work run as it is walked', async () => {
  const dir = tmp();
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.jsonl'), Array.from({ length: 21_000 }, (_, i) => rec(`m${i}`, iso(T0 + i))).join(''));
  await fresh(dir).importOutside(roots(root), on);
  let pauses = 0;
  const imp = fresh(dir, { pause: async () => void pauses++ });
  const [a, b] = await Promise.all([imp.union(), imp.union()]);
  assert.equal(a, b);
  assert.equal(pauses, 2, 'after the one piece, and once in the walk by day');
  assert.equal(total(await imp.rows(ALL, none())), 21_000);
  assert.equal(pauses, 3);
});

test('the switch found off as the last transcript ends writes nothing more', async () => {
  const dir = tmp();
  const root = tmp();
  transcripts(root, 1, 1);
  let asked = 0;
  const imp = fresh(dir);
  assert.deepEqual(await imp.importOutside(roots(root), () => ++asked < 3), { refused: 'off' });
});
