// RTF and ODT through textutil: what it is run with, and every way it fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { textutilHtml } = require('../electron/platform/textutilPreview.cjs');
const { readPreview } = require('../electron/platform/readPreview.cjs');

type Done = (error: Error | null, stdout: string) => void;
function stub(answer: (done: Done, stdin: EventEmitter) => void) {
  const calls: { args: string[]; options: Record<string, unknown>; input?: Buffer }[] = [];
  const run = (_bin: string, args: string[], options: Record<string, unknown>, done: Done) => {
    const call: (typeof calls)[number] = { args, options };
    calls.push(call);
    const stdin = Object.assign(new EventEmitter(), {
      end: (input: Buffer) => {
        call.input = input;
        answer(done, stdin);
      },
    });
    return { stdin };
  };
  return { run, calls };
}

test('the bytes go to textutil on stdin and its HTML comes back', async () => {
  const fake = stub((done) => done(null, '<p>hi</p>'));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rtf-'));
  const file = path.join(folder, 'a.rtf');
  fs.writeFileSync(file, '{\\rtf1 hi}');
  assert.deepEqual(await readPreview(file, { run: fake.run, platform: 'darwin' }), { kind: 'html', html: '<p>hi</p>' });
  assert.deepEqual(fake.calls[0].args, ['-convert', 'html', '-format', 'rtf', '-stdin', '-stdout', '-noload', '-nostore']);
  assert.equal(String(fake.calls[0].input), '{\\rtf1 hi}');
  assert.equal(fake.calls[0].options.timeout, 15_000);
  assert.equal(fake.calls[0].options.killSignal, 'SIGKILL');
});

test('no output, an error, a broken pipe and another system are failures', async () => {
  const mac = { platform: 'darwin' };
  for (const answer of [
    (done: Done) => done(null, ''),
    (done: Done) => done(new Error('killed'), '<p>partial</p>'),
    (_done: Done, stdin: EventEmitter) => void stdin.emit('error', new Error('EPIPE')),
  ])
    await assert.rejects(textutilHtml(Buffer.from('x'), 'odt', { ...mac, run: stub(answer).run }), /Could not read this document/);
  await assert.rejects(textutilHtml(Buffer.from('x'), 'odt', { platform: 'linux' }), /only be previewed on macOS/);
});

test('the real textutil converts a document', { skip: process.platform !== 'darwin' && 'only macOS has textutil' }, async () => {
  const html = await textutilHtml(Buffer.from('{\\rtf1\\ansi Real words}'), 'rtf');
  assert.match(html, /Real words/);
});
