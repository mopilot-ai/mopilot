// Uploads Chrome refuses for want of file access go to the page instead (#5871): bytes, names, types and events arrive as a person's pick would.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileInputPage } from './support/file-input-page.ts';

const require = createRequire(import.meta.url);
const {
  transferFiles,
  transferRefusal,
  typeOf,
  CHUNK_BYTES,
  MAX_TOTAL_BYTES,
} = require('../electron/capabilities/browser/pageFileTransfer.cjs');
const { ToolError } = require('../electron/capabilities/contract/registry.cjs');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'page-upload-'));
after(() => fs.rmSync(work, { recursive: true, force: true }));
const file = (name: string, data: Buffer | string) => {
  const p = path.join(work, name);
  fs.writeFileSync(p, data);
  return p;
};
const code = (c: string, re?: RegExp) => (e: any) => e?.code === c && (!re || re.test(e.message));
/** A send over a fake page's command table, recording each method. */
const over =
  (cdp: Record<string, (p: any) => any>, log: string[] = []) =>
  async (m: string, p: any) => {
    log.push(m);
    return cdp[m](p);
  };

test('a video bigger than one chunk, a photo and an empty file reach the input whole, with names, types and events', async () => {
  const video = Buffer.alloc(CHUNK_BYTES + 1234);
  for (let i = 0; i < video.length; i += 997) video[i] = i % 251;
  const files = [file('clip.MP4', video), file('cover.png', 'png-bytes'), file('empty.bin', '')];
  const page = fileInputPage();
  const log: string[] = [];
  assert.deepEqual(await transferFiles(over(page.cdp, log), { files, objectId: 'input-1' }), {});
  const got = page.input.files!;
  assert.deepEqual(
    got.map((f) => [f.name, f.type, f.size]),
    [
      ['clip.MP4', 'video/mp4', video.length],
      ['cover.png', 'image/png', 9],
      ['empty.bin', '', 0],
    ],
  );
  assert.ok(Buffer.from(await got[0].arrayBuffer()).equals(video), 'the video arrived byte for byte');
  assert.equal(await got[1].text(), 'png-bytes');
  assert.equal(got[0].lastModified, Math.round(fs.statSync(files[0]).mtimeMs));
  assert.deepEqual(page.input.events, ['input', 'change']);
  // the video took two chunks; the input the caller named is theirs, only the chunk holder is let go
  assert.equal(log.filter((m) => m === 'Runtime.callFunctionOn').length, 1 + 1 + 3 + 1);
  assert.deepEqual(page.released, ['obj-1']);
  assert.ok(!log.includes('DOM.resolveNode'));
});

test('a page that reads the files on change and clears the input took them: the upload succeeds once (#5926)', async () => {
  const page = fileInputPage({ clearsOnChange: true });
  assert.deepEqual(await transferFiles(over(page.cdp), { files: [file('reel.mp4', 'v'), file('shot.png', 'p')], objectId: 'input-1' }), {});
  assert.deepEqual(page.input.received, ['reel.mp4', 'shot.png']);
  assert.deepEqual(page.input.files, [], 'the page emptied the input itself');
});

test('a chooser names its input by backendNodeId or nodeId; one that is gone, or none named, says so', async () => {
  for (const at of [{ backendNodeId: 7 }, { nodeId: 3 }]) {
    const page = fileInputPage({ multiple: false });
    await transferFiles(over(page.cdp), { files: [file('a.txt', 'a')], ...at });
    assert.equal(await page.input.files![0].text(), 'a');
    assert.equal(page.input.files![0].type, 'text/plain');
    assert.deepEqual(page.released, ['input-1', 'obj-1'], 'what it resolved is released too');
  }
  const page = fileInputPage();
  await assert.rejects(transferFiles(over(page.cdp), { files: [], backendNodeId: 99 }), code('page_changed', /fresh snapshot/));
  await assert.rejects(transferFiles(over(page.cdp), { files: [] }), code('bad_args', /Name the file input/));
  // no files clears the input, as DOM.setFileInputFiles does
  await transferFiles(over(page.cdp), { objectId: 'input-1' });
  assert.deepEqual(page.input.files, []);
});

test('what the agent can fix is a ToolError, and nothing is read for it: another element, two files for a single input, a folder, too much', async () => {
  const a = file('one.txt', '1');
  const b = file('two.txt', '2');
  const notInput = fileInputPage({ type: 'text' });
  await assert.rejects(transferFiles(over(notInput.cdp), { files: [a], objectId: 'input-1' }), code('bad_args', /not a file input/));
  const single = fileInputPage({ multiple: false });
  await assert.rejects(transferFiles(over(single.cdp), { files: [a, b], objectId: 'input-1' }), code('bad_args', /takes one file/));
  const page = fileInputPage();
  await assert.rejects(transferFiles(over(page.cdp), { files: [work], objectId: 'input-1' }), code('bad_args', /is not a file/));
  const big = path.join(work, 'huge.mov');
  fs.closeSync(fs.openSync(big, 'w'));
  fs.truncateSync(big, MAX_TOTAL_BYTES + 1);
  await assert.rejects(transferFiles(over(page.cdp), { files: [big], objectId: 'input-1' }), code('too_large', /at most 512 MB/));
  assert.equal(page.input.files, null, 'the input was left as it was');
  // a missing file is the plain error fs gives
  await assert.rejects(transferFiles(over(page.cdp), { files: [path.join(work, 'gone.txt')], objectId: 'input-1' }), /ENOENT/);
});

test('a page that throws, gives no holder, or keeps fewer files fails with the cause, and still lets go', async () => {
  const a = file('x.txt', 'x');
  const page = fileInputPage();
  const throwing = (detail: any) => ({ ...page.cdp, 'Runtime.callFunctionOn': () => ({ exceptionDetails: detail }) });
  await assert.rejects(
    transferFiles(over(throwing({ exception: { description: 'boom' } })), { files: [a], objectId: 'input-1' }),
    /^Error: boom$/,
  );
  await assert.rejects(transferFiles(over(throwing({ text: 'Uncaught' })), { files: [a], objectId: 'input-1' }), /^Error: Uncaught$/);
  await assert.rejects(transferFiles(over(throwing({})), { files: [a], objectId: 'input-1' }), /the page refused the file/);

  const answers = (fn: (p: any) => any) => ({
    ...page.cdp,
    'Runtime.callFunctionOn': (p: any) => fn(p) ?? page.cdp['Runtime.callFunctionOn'](p),
  });
  const noHolder = answers((p) => (p.returnByValue ? undefined : { result: {} }));
  await assert.rejects(transferFiles(over(noHolder), { files: [a], objectId: 'input-1' }), /didn't make room/);
  const keepsNone = answers((p) => (/DataTransfer/.test(p.functionDeclaration) ? { result: {} } : undefined));
  await assert.rejects(transferFiles(over(keepsNone), { files: [a], objectId: 'input-1' }), /took 0 of 1 files/);

  // a release Chrome refuses is ignored
  const sticky = { ...page.cdp, 'Runtime.releaseObject': () => Promise.reject(new Error('gone')) };
  await transferFiles(over(sticky), { files: [a], objectId: 'input-1' });
  assert.equal(await page.input.files![0].text(), 'x');
});

test('types follow the extension, any case; an unknown one is empty, as Chrome gives', () => {
  assert.equal(typeOf('/a/B.JPG'), 'image/jpeg');
  assert.equal(typeOf('/a/clip.mov'), 'video/quicktime');
  assert.equal(typeOf('/a/notes'), '');
  assert.equal(typeOf('/a/x.unknownext'), '');
});

test('a transfer that failed names its cause; the file-access switch only for an extension Chrome shows it for', () => {
  const own = new ToolError('This file input takes one file; upload one at a time.', 'bad_args');
  assert.equal(transferRefusal(own, 'MoPilot', false), own);
  const mine = transferRefusal(new Error('boom'), 'MoPilot', false);
  assert.equal(mine.code, 'file_access');
  assert.equal(mine.message, "MoPilot couldn't hand the file to the page: boom.");
  const play = transferRefusal(new Error('boom'), 'Playwright Extension', true);
  assert.match(
    play.message,
    /: boom\. To let Chrome read the file itself, .*Details under "Playwright Extension", and turn on "Allow access to file URLs"/,
  );
});
