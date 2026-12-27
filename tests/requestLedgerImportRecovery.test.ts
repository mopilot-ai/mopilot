// The imported usage when something is wrong (electron/ledger backfill.cjs): a bad part beside an older MoPilot's single file,
// a part found bad while reading transcripts, a disk that takes no write, and folders or transcripts that cannot be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ALL, ImportUnreadable, T0, fresh, iso, none, on, rec, roots, tmp, total, transcripts, writes } from './support/ledgerImportKit.ts';

const require = createRequire(import.meta.url);
const { pieceOf } = require('../electron/ledger/importStore.cjs');

const manifestOf = (dir: string) => path.join(dir, 'imported', 'manifest.json');
const pieceAt = (dir: string, file: string) => path.join(dir, 'imported', pieceOf(file));
const request = (id: string) => [id, 's9', iso(T0), 'claude-opus-4-8', 10, 1, 0, 0];
const single = (dir: string, files: Record<string, unknown>) =>
  fs.writeFileSync(path.join(dir, 'imported.json'), JSON.stringify({ v: 2, files }));
const sum = async (imp: any) => total(await imp.rows(ALL, none()));
const complete = async (imp: any) => (await imp.union()).complete;
const quiet = (t: any) => t.mock.method(console, 'debug', () => {});

test('a bad part beside an older MoPilot’s single file is put aside, never that file', async (t) => {
  quiet(t);
  const breaks = [
    (dir: string) => fs.writeFileSync(manifestOf(dir), '{'),
    (dir: string, a: string) => fs.rmSync(pieceAt(dir, a)),
    (dir: string, a: string) => fs.writeFileSync(pieceAt(dir, a), '{'),
  ];
  for (const harm of breaks) {
    const dir = tmp();
    const root = tmp();
    const a = path.join(root, 'a.jsonl');
    fs.writeFileSync(a, rec('a1', iso(T0)));
    await fresh(dir).importOutside(roots(root), on);
    harm(dir, a);
    // the older one's own import: a transcript since deleted, and one that is still there
    const gone = path.join(root, 'gone.jsonl');
    single(dir, { [gone]: { stamp: '1:1', requests: [request('g1'), request('g2')] }, [a]: { stamp: '1:1', requests: [request('a1')] } });
    const imp = fresh(dir);
    await imp.importOutside(roots(root), on);
    assert.equal(await sum(imp), 3);
    assert.equal(await complete(imp), true);
    assert.equal(fs.existsSync(path.join(dir, 'imported.json')), false);
    assert.ok(
      fs.readdirSync(dir).some((n) => n.startsWith('imported.before-pieces-')),
      'the single file was taken in',
    );
    assert.ok(await imp.setAside());
  }
});

/** Two transcripts that share a part. */
function sharing(root: string) {
  const a = path.join(root, 'a.jsonl');
  let i = 0;
  let b = path.join(root, `b${i}.jsonl`);
  while (pieceOf(b) !== pieceOf(a)) b = path.join(root, `b${++i}.jsonl`);
  return [a, b];
}

test('a part found bad only while reading has all its transcripts read again in the same run', async (t) => {
  quiet(t);
  for (const stop of [false, true]) {
    const dir = tmp();
    const root = tmp();
    const [a, b] = sharing(root);
    fs.writeFileSync(a, rec('a1', iso(T0)));
    fs.writeFileSync(b, rec('b1', iso(T0)));
    await fresh(dir).importOutside(roots(root), on);
    const piece = pieceAt(dir, a);
    fs.writeFileSync(piece, 'x'.repeat(fs.statSync(piece).size));
    fs.appendFileSync(a, rec('a2', iso(T0 + 1)));
    const imp = fresh(dir);
    if (stop) {
      const real = imp.lines;
      imp.lines = (f: string, how: any) => {
        imp.stop('stop');
        return real(f, how);
      };
      await imp.importOutside(roots(root), on);
      assert.equal(await complete(imp), false, 'stopped before the part was whole again');
      continue;
    }
    const result = await imp.importOutside(roots(root), on);
    assert.equal(result.claude.read, 2);
    assert.equal(await sum(imp), 3);
    assert.equal(await complete(imp), true);
    assert.deepEqual(imp.status().done, imp.status().total);
  }
});

/** A disk that takes no write, and the reads of the single file. */
function full(dir: string) {
  const state = { full: true, reads: 0 };
  const imp = fresh(dir, {
    fsp: {
      ...fs.promises,
      readFile: (file: string, enc: BufferEncoding) => {
        if (file.endsWith('imported.json')) state.reads++;
        return fs.promises.readFile(file, enc);
      },
    },
    write: async (file: string, text: string) => {
      if (state.full) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      fs.writeFileSync(file, text);
    },
  });
  return { imp, state };
}

test('a move that cannot be written still shows the single file, which is read once', async (t) => {
  quiet(t);
  const dir = tmp();
  single(dir, { '/gone/g.jsonl': { stamp: '1:1', requests: [request('g1'), request('g2')] } });
  const { imp, state } = full(dir);
  assert.equal(await sum(imp), 2);
  const reads = state.reads;
  assert.equal(await sum(imp), 2);
  assert.equal(await complete(imp), true);
  assert.equal(state.reads, reads, 'not parsed again while nothing changed');
  assert.ok(fs.existsSync(path.join(dir, 'imported.json')), 'kept');
  // room again: the next press moves it
  state.full = false;
  await imp.importOutside(roots(tmp()), on);
  assert.equal(fs.existsSync(path.join(dir, 'imported.json')), false);
  assert.equal(await sum(imp), 2);
});

test('beside the parts, the single file’s later reads count and its earlier ones do not', async (t) => {
  quiet(t);
  const dir = tmp();
  const root = tmp();
  const [a, b] = transcripts(root, 2, 2);
  await fresh(dir).importOutside(roots(root), on);
  single(dir, {
    [a]: { stamp: '1:1', requests: [request('old')] },
    [b]: { stamp: `1:${Date.now() + 60_000}`, requests: [request('later')] },
  });
  // the first transcript keeps the part's two requests, the second has the single file's one
  assert.equal(await sum(full(dir).imp), 3);
});

test('a single file or a part that cannot be read is said, without parsing the single file again', async (t) => {
  quiet(t);
  for (const bad of ['single', 'part', 'manifest']) {
    const dir = tmp();
    const root = tmp();
    const [a] = transcripts(root, 1, 1);
    await fresh(dir).importOutside(roots(root), on);
    if (bad === 'single') fs.writeFileSync(path.join(dir, 'imported.json'), '{');
    else {
      single(dir, { [a]: { stamp: '1:1', requests: [request('x')] } });
      fs.writeFileSync(bad === 'part' ? pieceAt(dir, a) : manifestOf(dir), '{');
    }
    const { imp, state } = full(dir);
    await assert.rejects(sum(imp), ImportUnreadable, bad);
    const reads = state.reads;
    await assert.rejects(sum(imp), ImportUnreadable, bad);
    assert.equal(state.reads, reads, bad);
  }
});

/** A history stopped after the first of three transcripts, over a folder of its own. */
async function stopped() {
  const dir = tmp();
  const root = path.join(tmp(), 'projects');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  transcripts(path.join(root, 'sub'), 3, 1);
  const imp = fresh(dir);
  const real = imp.lines;
  imp.lines = (f: string, how: any) => {
    imp.stop('stop');
    return real(f, how);
  };
  await imp.importOutside(roots(root), on);
  return { dir, root };
}

const refusing = (dir: string, at: (p: string) => boolean) =>
  fresh(dir, {
    fsp: {
      ...fs.promises,
      readdir: async (p: string, o: any) => {
        if (at(p)) throw Object.assign(new Error('denied'), { code: 'EACCES' });
        return fs.promises.readdir(p, o);
      },
    },
  });

test('a history cut short stays said while its folder cannot be listed or is gone', async (t) => {
  quiet(t);
  for (const how of ['denied', 'moved', 'denied then moved', 'denied below']) {
    const { dir, root } = await stopped();
    const move = () => fs.renameSync(root, `${root}.away`);
    if (how.startsWith('denied')) {
      const at = how === 'denied below' ? path.join(root, 'sub') : root;
      const imp = refusing(dir, (p) => p === at);
      await imp.importOutside(roots(root), on);
      assert.equal(await complete(imp), false, how);
    }
    if (how.endsWith('moved')) move();
    const imp = fresh(dir);
    await imp.importOutside(roots(root), on);
    if (how === 'moved' || how === 'denied then moved') {
      assert.equal(await complete(imp), false, how);
      fs.renameSync(`${root}.away`, root);
      await imp.importOutside(roots(root), on);
    }
    assert.equal(await complete(imp), true, how);
    assert.equal(await sum(imp), 3, how);
  }
});

test('a folder that could not be listed makes a whole history partial, written once', async (t) => {
  quiet(t);
  const dir = tmp();
  const root = tmp();
  transcripts(root, 2, 1);
  await fresh(dir).importOutside(roots(root), on);
  const imp = refusing(dir, (p) => p === root);
  const w = writes();
  imp.write = w.write;
  await imp.importOutside(roots(root), on);
  await imp.importOutside(roots(root), on);
  assert.equal(w.done.length, 1);
  assert.equal(await complete(imp), false);
});

test('a transcript that always fails keeps the history partial and a press with nothing new writes nothing', async (t) => {
  quiet(t);
  const dir = tmp();
  const root = tmp();
  const [bad] = transcripts(root, 3, 1);
  const w = writes();
  const imp = fresh(dir, { write: w.write });
  const real = imp.lines;
  imp.lines = (f: string, how: any) => {
    if (f === bad) throw new Error('a line is too long');
    return real(f, how);
  };
  await imp.importOutside(roots(root), on);
  assert.equal(await complete(imp), false, 'never read, so not whole');
  w.done.length = 0;
  const again = await imp.importOutside(roots(root), on);
  assert.equal(again.claude.failed, 1);
  assert.deepEqual(w.done, []);
  assert.equal(await complete(imp), false);
});
