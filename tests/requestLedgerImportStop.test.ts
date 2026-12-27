// An import that can stop (electron/ledger backfill.cjs): by the person, at quit and when the request log is switched off;
// what was finished is kept and said to be incomplete, the newest transcripts are read first, and how far it is is told at most
// once a second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ALL,
  LedgerImport,
  RequestLedger,
  T0,
  dayOf,
  iso,
  none,
  on,
  rec,
  roots,
  storedFiles,
  tmp,
  total,
  writes,
} from './support/ledgerImportKit.ts';

const require = createRequire(import.meta.url);
const { appLeaves } = require('../electron/platform/winbin.cjs');

/** `n` transcripts of one request, t0 the newest. */
function files(n: number) {
  const root = tmp();
  const list = Array.from({ length: n }, (_, i) => {
    const file = path.join(root, `t${i}.jsonl`);
    fs.writeFileSync(file, rec(`m${i}`, iso(T0 - i), { session: `s${i}` }));
    fs.utimesSync(file, new Date(T0 - i * 60_000), new Date(T0 - i * 60_000));
    return file;
  });
  return { root, list };
}

/** An import that does `at` before it reads the file number `when` (from 0), on a clock of its own. */
function paced(o: { dir: string; when?: number; at?: (imp: any) => void; step?: number; write?: any }) {
  let now = T0;
  const read: string[] = [];
  const imp = new LedgerImport({
    dir: () => o.dir,
    dayOf,
    now: () => now,
    pause: async () => {},
    ...(o.write ? { write: o.write } : {}),
    lines: (file: string) => {
      if (read.length === (o.when ?? -1)) o.at?.(imp);
      read.push(path.basename(file));
      now += o.step ?? 0;
      return fs.readFileSync(file, 'utf8').split('\n');
    },
  });
  return { imp, read };
}

const stored = (dir: string) =>
  Object.keys(storedFiles(dir))
    .map((f) => path.basename(f))
    .sort();
const complete = async (dir: string) => (await paced({ dir }).imp.union()).complete;

test('a stop keeps what was finished, newest first, and the next press goes on from there', async () => {
  const dir = tmp();
  const { root } = files(8);
  const first = paced({ dir, when: 3, at: (imp) => imp.stop('stop') });
  const found: any = await first.imp.importOutside(roots(root), on);
  assert.equal(found.stopped, true);
  assert.deepEqual(first.read, ['t0.jsonl', 't1.jsonl', 't2.jsonl', 't3.jsonl']);
  assert.deepEqual(stored(dir), ['t0.jsonl', 't1.jsonl', 't2.jsonl', 't3.jsonl']);
  assert.equal(await complete(dir), false);
  const second = paced({ dir });
  const rest: any = await second.imp.importOutside(roots(root), on);
  assert.equal(rest.stopped, undefined);
  assert.equal(second.read.length, 4);
  assert.equal(await complete(dir), true);
  assert.equal(total(await second.imp.rows(ALL, none())), 8);
});

test('at quit it stops at once and writes nothing more; what was saved on the way is kept', async () => {
  const dir = tmp();
  const { root } = files(8);
  const { done, write } = writes();
  let atQuit = -1;
  const run = paced({
    dir,
    write,
    step: 16_000,
    when: 5,
    at: () => {
      atQuit = done.length;
      appLeaves();
    },
  });
  try {
    await run.imp.importOutside(roots(root), on);
  } finally {
    appLeaves(false);
  }
  assert.equal(run.read.length, 6, 'no file after the quit');
  assert.equal(done.length, atQuit, 'nothing written after the quit');
  assert.deepEqual(stored(dir), ['t0.jsonl', 't1.jsonl', 't2.jsonl', 't3.jsonl'], 'saved every half minute');
  assert.equal(await complete(dir), false);
});

test('the request log switched off during it: nothing more is written', async () => {
  const dir = tmp();
  const { root } = files(6);
  const { done, write } = writes();
  let enabled = true;
  let before = -1;
  const run = paced({
    dir,
    write,
    when: 2,
    at: () => {
      enabled = false;
      before = done.length;
    },
  });
  assert.deepEqual(await run.imp.importOutside(roots(root), () => enabled), { refused: 'off' });
  assert.equal(done.length, before);
  assert.equal(run.read.length, 3);
  assert.equal(await complete(dir), false);
});

test('a stop while a transcript is being streamed leaves that one out, not failed', async () => {
  const dir = tmp();
  const root = tmp();
  const file = path.join(root, 'a.jsonl');
  fs.writeFileSync(file, rec('a', iso(T0)));
  const imp = new LedgerImport({ dir: () => dir, dayOf, pause: async () => {} });
  const real = imp.lines;
  imp.lines = (f: string, how: any) => {
    imp.stop('stop');
    return real(f, how);
  };
  const found: any = await imp.importOutside(roots(root), on);
  assert.deepEqual(found.claude, { files: 1, read: 0, failed: 0 });
  assert.deepEqual(stored(dir), []);
});

test('a press while a stopped run is still ending starts a new one after it', async () => {
  const dir = tmp();
  const { root } = files(3);
  let again: Promise<any> | null = null;
  const run = paced({
    dir,
    when: 0,
    at: (imp) => {
      imp.stop('stop');
      again = imp.importOutside(roots(root), on);
    },
  });
  await run.imp.importOutside(roots(root), on);
  assert.equal((await (again as unknown as Promise<any>)).stopped, undefined);
  assert.deepEqual(stored(dir), ['t0.jsonl', 't1.jsonl', 't2.jsonl']);
  run.imp.stop('stop');
});

test('a stop before anything was listed ends it without reading', async () => {
  const dir = tmp();
  const { root } = files(3);
  const run = paced({ dir });
  const done = run.imp.importOutside(roots(root), on);
  run.imp.stop('stop');
  assert.equal(((await done) as any).stopped, true);
  assert.equal(run.read.length, 0);
});

test('how far it is is told at most once a second, the end included', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const dir = tmp();
  const { root } = files(5);
  const told: any[] = [];
  const imp = new LedgerImport({
    dir: () => dir,
    dayOf,
    pause: async () => {},
    lines: (file: string) => {
      t.mock.timers.tick(400);
      return fs.readFileSync(file, 'utf8').split('\n');
    },
  });
  imp.onProgress = (s: any) => told.push({ at: Date.now() - T0, ...s });
  assert.deepEqual(imp.status(), { running: false, done: 0, total: 0 });
  await imp.importOutside(roots(root), on);
  t.mock.timers.tick(1000);
  assert.ok(told.length >= 2);
  for (let i = 1; i < told.length; i++) assert.ok(told[i].at - told[i - 1].at >= 1000, JSON.stringify(told.map((s) => s.at)));
  assert.equal(told[0].running, true);
  assert.equal(told.at(-1).running, false);
  assert.deepEqual([told.at(-1).done, told.at(-1).total], [5, 5]);
  assert.equal(told.at(-1).result.claude.read, 5);
  assert.deepEqual(imp.status().total, 5);
});

test('a run that fails says so', async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'imported'));
  fs.writeFileSync(path.join(dir, 'imported', 'manifest.json'), JSON.stringify({ v: 4 }));
  const imp = new LedgerImport({ dir: () => dir, dayOf });
  await assert.rejects(imp.importOutside(roots(tmp()), on), /newer MoPilot/);
  assert.equal(imp.status().running, false);
  assert.equal(imp.status().failed, true);
  assert.equal(fs.readFileSync(path.join(dir, 'imported', 'manifest.json'), 'utf8'), '{"v":4}', 'left as it is');
});

test('a summary says while the imported history is not complete', async () => {
  const dir = tmp();
  const { root } = files(4);
  const l = new RequestLedger({ dir, now: () => T0 });
  l.imports.pause = async () => {};
  const real = l.imports.lines;
  l.imports.lines = (f: string, how: any) => {
    l.imports.stop('stop');
    l.imports.lines = real;
    return real(f, how);
  };
  await l.importOutside(roots(root));
  assert.equal((await l.summary()).partial, true);
  await l.importOutside(roots(root));
  assert.equal('partial' in (await l.summary()), false);
});

test('the window asks how far it is, is told as it goes, and stops it', async () => {
  const { register } = require('../electron/app/ipc/ledger.cjs');
  const handlers = new Map<string, any>();
  const ipc = { handle: (channel: string, fn: any) => handlers.set(channel, fn) };
  const dir = tmp();
  const { root } = files(3);
  const l = new RequestLedger({ dir });
  const told: any[] = [];
  let ledger: any = null;
  register(
    ipc,
    { shell: {}, broadcastAll: (channel: string, status: any) => told.push([channel, status.running]) },
    () => ledger,
    () => roots(root),
  );
  assert.deepEqual(await handlers.get('ledger:importStatus')(), { running: false, done: 0, total: 0 });
  assert.equal(await handlers.get('ledger:stopImport')(), undefined);
  ledger = { store: l };
  const running = handlers.get('ledger:importOutside')();
  await handlers.get('ledger:stopImport')();
  assert.equal((await running).stopped, true);
  assert.equal((await handlers.get('ledger:importStatus')()).running, false);
  assert.deepEqual(told[0], ['ledger:importing', true]);
});
