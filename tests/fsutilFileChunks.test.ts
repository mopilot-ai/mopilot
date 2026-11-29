// fileChunks and fileInfo (platform/fsutil.cjs): a file read a chunk at a time, closed however the reader stops.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fileChunks, fileInfo } = require('../electron/platform/fsutil.cjs');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'file-chunks-'));
after(() => fs.rmSync(work, { recursive: true, force: true }));

test('a file comes in chunks of at most the size asked, the last one short; an empty file gives none', async () => {
  const file = path.join(work, 'ten.bin');
  fs.writeFileSync(file, Buffer.from('0123456789'));
  const got: string[] = [];
  for await (const c of fileChunks(file, 4)) got.push(c.toString());
  assert.deepEqual(got, ['0123', '4567', '89']);
  const empty = path.join(work, 'empty.bin');
  fs.writeFileSync(empty, '');
  const none: Buffer[] = [];
  for await (const c of fileChunks(empty, 4)) none.push(c);
  assert.deepEqual(none, []);
  assert.deepEqual(await fileInfo(file), { isFile: true, size: 10, mtimeMs: fs.statSync(file).mtimeMs });
  assert.equal((await fileInfo(work)).isFile, false);
});

test('a reader that stops early, or fails, closes the file', async () => {
  const file = path.join(work, 'stop.bin');
  fs.writeFileSync(file, Buffer.alloc(64, 1));
  const opened = fs.promises.open;
  const closed: number[] = [];
  // count the closes of the handles fileChunks opens
  (fs.promises as any).open = async (...args: any[]) => {
    const fh = await (opened as any)(...args);
    const close = fh.close.bind(fh);
    fh.close = async () => {
      closed.push(fh.fd);
      return close();
    };
    return fh;
  };
  try {
    for await (const _ of fileChunks(file, 8)) break;
    assert.equal(closed.length, 1, 'a break closes it');
    await assert.rejects(
      (async () => {
        for await (const _ of fileChunks(file, 8)) throw new Error('page refused');
      })(),
      /page refused/,
    );
    assert.equal(closed.length, 2, 'a failing reader closes it');
  } finally {
    (fs.promises as any).open = opened;
  }
  await assert.rejects(fileInfo(path.join(work, 'gone.bin')), /ENOENT/);
});
