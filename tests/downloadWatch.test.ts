// electron/harness/downloadWatch.cjs and its use by HarnessRuns: an install that names its download file shows the
// bytes so far on the run, ignores a leftover file until it changes, stops with the run and never fails it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { watchDownload, statFile, POLL_MS } = require('../electron/harness/downloadWatch.cjs');
const { HarnessRuns } = require('../electron/harness/harnessRuns.cjs');
const { installLines } = await import('../shared/harnessInstall.mjs');
const { downloadedText } = await import('../src/components/harness/downloadedText.ts');

type Stat = { size: number; mtimeMs: number } | null;
function fake(files: Record<string, Stat>, o: { throws?: boolean } = {}) {
  const ticks: (() => void)[] = [];
  const seen: number[] = [];
  let cancelled = 0;
  let stats = 0;
  const w = watchDownload({
    files: ['~/.cache/a/agy.tar.gz', '~/.cache/a/agy'],
    home: '/h',
    onBytes: (b: number) => seen.push(b),
    stat: async (p: string) => {
      stats++;
      if (o.throws) throw new Error('boom');
      return files[p] ?? null;
    },
    every: (fn: () => void, ms: number) => {
      assert.equal(ms, POLL_MS);
      ticks.push(fn);
      return () => void cancelled++;
    },
  });
  const tick = async () => {
    const before = stats;
    await waitFor(() => (ticks[0](), stats > before), 'a look at the files');
    await new Promise((r) => setImmediate(r));
  };
  const tickStopped = async () => {
    ticks[0]();
    await new Promise((r) => setTimeout(r, 20));
  };
  return { w, tick, tickStopped, seen, files, cancelled: () => cancelled };
}

test('the largest of the named files is the progress, reported when it changes', async () => {
  const f = fake({});
  await new Promise((r) => setImmediate(r));
  await f.tick();
  assert.deepEqual(f.seen, []); // nothing there yet: nothing said
  f.files['/h/.cache/a/agy.tar.gz'] = { size: 5_000_000, mtimeMs: 1 };
  await f.tick();
  await f.tick();
  f.files['/h/.cache/a/agy.tar.gz'] = { size: 9_000_000, mtimeMs: 2 };
  f.files['/h/.cache/a/agy'] = { size: 1, mtimeMs: 2 };
  await f.tick();
  assert.deepEqual(f.seen, [5_000_000, 9_000_000]);
  f.w();
  assert.equal(f.cancelled(), 1);
  f.files['/h/.cache/a/agy.tar.gz'] = { size: 99, mtimeMs: 3 };
  await f.tickStopped();
  assert.deepEqual(f.seen, [5_000_000, 9_000_000]);
});

test('a leftover file counts only once it changes', async () => {
  const f = fake({ '/h/.cache/a/agy': { size: 230_000_000, mtimeMs: 7 } });
  await new Promise((r) => setImmediate(r));
  await f.tick();
  assert.deepEqual(f.seen, []);
  f.files['/h/.cache/a/agy'] = { size: 1000, mtimeMs: 8 };
  await f.tick();
  assert.deepEqual(f.seen, [1000]);
  f.w();
});

test('a failing look is ignored and the watch goes on', async () => {
  const f = fake({}, { throws: true });
  await f.tick();
  await f.tick();
  assert.deepEqual(f.seen, []);
  f.w();
});

test('the real stat reads a file and says null for one that is not there', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dlwatch-'));
  try {
    fs.writeFileSync(path.join(home, 'agy'), 'x'.repeat(1234));
    assert.equal((await statFile(path.join(home, 'agy')))?.size, 1234);
    assert.equal(await statFile(path.join(home, 'none')), null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the default timer polls once a second and stops with the watch', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const seen: number[] = [];
  let size = 10;
  try {
    const stop = watchDownload({
      files: ['~/a'],
      home: '/h',
      onBytes: (b: number) => seen.push(b),
      stat: async () => ({ size, mtimeMs: size }),
    });
    await new Promise((r) => setImmediate(r));
    size = 20;
    mock.timers.tick(POLL_MS);
    await waitFor(() => seen.length === 1, 'the size');
    assert.deepEqual(seen, [20]);
    stop();
    size = 30;
    mock.timers.tick(POLL_MS * 3);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(seen, [20]);
  } finally {
    mock.timers.reset();
  }
});

function runs(watch: any) {
  const sent: any[] = [];
  const r = new HarnessRuns({
    pty: { spawn: () => undefined, write: () => undefined, resize: () => undefined, kill: () => undefined },
    home: () => '/h',
    platform: 'darwin',
    broadcast: (ch: string, p: any) => sent.push([ch, structuredClone(p)]),
    afterExit: async () => undefined,
    watchDownload: watch,
    defer: (fn: () => void) => fn(),
  });
  return { r, sent };
}

test('a run of a method with progressFiles publishes the downloaded bytes, and stops watching when it ends', async () => {
  const cb: { onBytes?: (n: number) => void; args?: any } = {};
  let stopped = 0;
  const { r, sent } = runs((a: any) => {
    cb.args = a;
    cb.onBytes = a.onBytes;
    return () => void stopped++;
  });
  const idx = installLines('acp:antigravity', 'darwin', null).find((l: any) => l.via === 'script')!.index;
  const started = r.start('acp:antigravity', idx);
  assert.equal(started.ok, true);
  assert.equal(started.run.downloaded, null);
  assert.deepEqual(cb.args.files, ['~/.cache/antigravity/staging/agy.tar.gz', '~/.cache/antigravity/staging/agy']);
  assert.equal(cb.args.home, '/h');
  cb.onBytes!(84_000_000);
  assert.equal(r.list()[0].downloaded, 84_000_000);
  assert.equal(sent.at(-1)[1][0].downloaded, 84_000_000);
  assert.equal('unwatch' in r.list()[0], false);
  await r.finish(
    r.find((x: any) => x.state === 'running'),
    0,
  );
  assert.equal(stopped, 1);
  const before = sent.length;
  cb.onBytes!(1);
  assert.equal(sent.length, before);
  assert.equal(r.list()[0].downloaded, 84_000_000);
});

test('a run of a method without progressFiles watches nothing', () => {
  let called = 0;
  const { r } = runs(() => void called++);
  assert.equal(r.start('acp:gemini', 0).ok, true);
  assert.equal(called, 0);
});

test('downloaded bytes read as KB, MB or GB', () => {
  assert.equal(downloadedText(10), '1 KB');
  assert.equal(downloadedText(480_000), '480 KB');
  assert.equal(downloadedText(84_400_000), '84 MB');
  assert.equal(downloadedText(1_234_000_000), '1.2 GB');
});
