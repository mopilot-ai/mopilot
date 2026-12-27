// What is kept of another program's files (electron/platform/statCache.cjs): good while the stat is the same, on disk
// between runs, and read again whole when the file is missing, damaged or of another version or key.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { appWriter, createStatCache, statSig } = require('../electron/platform/statCache.cjs');
const { REMOVE } = require('../electron/platform/writeBehind.cjs');
const { processEnds } = require('../electron/platform/endsWithProcess.cjs');

function tmp(t: any) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stat-cache-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const make = (dir: string, o: any = {}) => createStatCache({ name: 'kept.json', version: 1, key: () => 'k', dir: () => dir, ...o });
const kept = (dir: string) => path.join(dir, 'kept.json');
const onDisk = (dir: string) => JSON.parse(fs.readFileSync(kept(dir), 'utf8')).entries;

test('a value is kept while the stat is the same, and written for the next run with mode 0600', async (t) => {
  const dir = tmp(t);
  const cache = make(dir);
  cache.set('a', '1', { n: 1 });
  assert.deepEqual(cache.get('a', '1'), { n: 1 });
  assert.equal(cache.get('a', '2'), undefined);
  assert.equal(cache.get('b', '1'), undefined);
  assert.equal(fs.existsSync(kept(dir)), false, 'written a little later, not at once');
  await appWriter.flush();
  assert.equal(fs.statSync(kept(dir)).mode & 0o777, 0o600);
  assert.deepEqual(make(dir).get('a', '1'), { n: 1 });
  const s = fs.statSync(kept(dir));
  assert.equal(statSig(s), `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}`);
});

test('what is still unwritten when the process ends is written then', (t) => {
  const dir = tmp(t);
  const cache = make(dir);
  cache.set('a', '1', 'value');
  processEnds(true);
  t.after(() => processEnds(false));
  assert.deepEqual(onDisk(dir), { a: ['1', 'value'] });
});

test('gone files are pruned and a deleted value leaves the file', async (t) => {
  const dir = tmp(t);
  const cache = make(dir);
  cache.set('a', '1', 1);
  cache.set('b', '1', 2);
  cache.set('c', '1', 3);
  cache.prune((id: string) => id !== 'a');
  cache.delete('b');
  cache.delete('nothing');
  await appWriter.flush();
  assert.deepEqual(onDisk(dir), { c: ['1', 3] });
});

test('a damaged, other-version, other-key or misshapen file means reading everything', async (t) => {
  const dir = tmp(t);
  for (const text of [
    '{"v":1,"key":"k",',
    '{"v":2,"key":"k","entries":{"a":["1",1]}}',
    '{"v":1,"key":"other","entries":{"a":["1",1]}}',
    '{"v":1,"key":"k","entries":{"a":7}}',
    '{"v":1,"key":"k"}',
  ]) {
    fs.writeFileSync(kept(dir), text);
    assert.equal(make(dir).entries().size, 0, text);
    assert.equal(fs.existsSync(kept(dir)), false, `it goes: ${text}`);
  }
  fs.writeFileSync(kept(dir), '{"v":1,"key":"k","entries":{"a":[1,"sig not text"],"b":["1","bad"],"c":["1","good"]}}');
  assert.deepEqual(
    [
      ...make(dir, { valid: (v: string) => v === 'good' })
        .entries()
        .keys(),
    ],
    ['c'],
  );
  // a file that cannot be removed is left, and nothing is read from it
  fs.rmSync(kept(dir));
  fs.mkdirSync(kept(dir));
  assert.equal(make(dir).entries().size, 0);
});

test('another key never shows the values of the first', async (t) => {
  const dir = tmp(t);
  let key = 'one';
  const cache = make(dir, { key: () => key });
  cache.set('a', '1', 'of one');
  await appWriter.flush();
  key = 'two';
  assert.equal(cache.get('a', '1'), undefined);
  assert.equal(fs.existsSync(kept(dir)), false);
});

test('with no key or no data folder the values stay in memory', async (t) => {
  const dir = tmp(t);
  const unkeyed = make(dir, { key: () => null });
  unkeyed.set('a', '1', 1);
  assert.equal(unkeyed.get('a', '1'), 1);
  const homeless = createStatCache({
    name: 'kept.json',
    version: 1,
    key: () => 'k',
    dir: () => {
      throw new Error('no data folder');
    },
  });
  homeless.set('a', '1', 1);
  homeless.recheck();
  assert.equal(homeless.get('a', '1'), 1);
  const fresh = make(dir);
  fresh.changed();
  await appWriter.flush();
  assert.equal(fs.existsSync(kept(dir)), false, 'nothing was read yet: nothing to write');
});

test('a value that may not be on disk is never written, and a file holding one goes at once', async (t) => {
  const dir = tmp(t);
  let banned = '';
  const mayStore = (v: string) => v !== banned;
  const cache = make(dir, { mayStore });
  cache.set('a', '1', 'fine');
  cache.set('b', '1', 'word');
  await appWriter.flush();
  cache.recheck();
  assert.equal(appWriter.pending(kept(dir)), false, 'a file that holds only what it may stays');
  banned = 'word';
  cache.recheck();
  assert.equal(fs.existsSync(kept(dir)), false);
  await appWriter.flush();
  assert.deepEqual(onDisk(dir), { a: ['1', 'fine'] });
  // not read in this run: the file of the last one goes all the same
  banned = 'fine';
  make(dir, { mayStore }).recheck();
  assert.equal(fs.existsSync(kept(dir)), false);
  // a write on its way is dropped and made again
  cache.set('c', '1', 'later');
  banned = '';
  cache.recheck();
  await appWriter.flush();
  assert.equal(onDisk(dir).c[1], 'later');
  // held by the file of an earlier run: it goes as soon as it is read, and the rest is written again
  banned = '';
  await appWriter.flush();
  banned = 'later';
  assert.equal(make(dir, { mayStore }).entries().size > 0, true);
  assert.equal(fs.existsSync(kept(dir)), false);
  await appWriter.flush();
  assert.doesNotMatch(fs.readFileSync(kept(dir), 'utf8'), /later/);
  // damaged: it goes
  fs.writeFileSync(kept(dir), 'damaged');
  make(dir, { mayStore }).recheck();
  assert.equal(fs.existsSync(kept(dir)), false);
});

test('a write that keeps failing is noted and never thrown', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'file'), '');
  const cache = make(path.join(dir, 'file', 'inside'));
  cache.set('a', '1', 1);
  mock.method(console, 'error', () => {});
  t.after(() => mock.restoreAll());
  for (let i = 0; i < 6; i++) appWriter.flushSync();
  assert.equal(cache.get('a', '1'), 1);
  appWriter.cancel(path.join(dir, 'file', 'inside', 'kept.json'));
});

test('the writer removes a file it is told to', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(kept(dir), '{}');
  appWriter.set(kept(dir), () => REMOVE);
  appWriter.flushSync();
  assert.equal(fs.existsSync(kept(dir)), false);
});
