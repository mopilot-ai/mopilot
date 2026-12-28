// Going through a transcript's records a chunk at a time (electron/platform/claudeTranscriptLines.cjs): a line cut by a chunk's end is read whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { eachRecord, holdsText, CHUNK } = createRequire(import.meta.url)('../electron/platform/claudeTranscriptLines.cjs');

async function read(text: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-lines-'));
  const file = path.join(dir, 't.jsonl');
  try {
    fs.writeFileSync(file, text);
    const seen: any[] = [];
    await eachRecord(file, (record: any) => seen.push(record));
    return seen;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('every record is visited in order, one without a uuid too; blank lines and lines that are no record are not', async () => {
  const text = '\n{"uuid":"a"}\n\n{"type":"mode"}\n[1]\nnot json\n{"uuid":"b"}\r\n{"uuid":"last"}';
  assert.deepEqual(await read(text), [{ uuid: 'a' }, { type: 'mode' }, { uuid: 'b' }, { uuid: 'last' }], 'the last line needs no newline');
  assert.deepEqual(await read('{"uuid":"a"}\n{"uuid":"ha'), [{ uuid: 'a' }], 'one still being written is left out');
  assert.deepEqual(await read(''), []);
});

test('a line that lies across two chunks, or fills several, is one record, its characters whole', async () => {
  // the chunk ends inside the second line, in the middle of a character of three bytes
  const head = `{"uuid":"a","pad":"${'x'.repeat(CHUNK - 60)}"}\n`;
  const long = `{"uuid":"b","text":"${'字'.repeat(CHUNK)}"}\n`;
  const seen = await read(`${head}${long}{"uuid":"c"}\n`);
  assert.deepEqual(
    seen.map((r) => r.uuid),
    ['a', 'b', 'c'],
  );
  assert.equal(seen[1].text, '字'.repeat(CHUNK));
});

test('a record comes with where its line begins in the file, in a later chunk as in the first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-lines-'));
  const file = path.join(dir, 't.jsonl');
  try {
    const lines = ['{"uuid":"a"}', `{"uuid":"b","pad":"${'x'.repeat(CHUNK)}"}`, '{"uuid":"c"}', '{"uuid":"d"}'];
    fs.writeFileSync(file, lines.join('\n'));
    const seen: [string, number][] = [];
    await eachRecord(file, (record: any, from: number) => seen.push([record.uuid, from]));
    const b = lines[0].length + 1;
    const c = b + lines[1].length + 1;
    assert.deepEqual(seen, [
      ['a', 0],
      ['b', b],
      ['c', c],
      ['d', c + lines[2].length + 1],
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a text is found wherever it stands, also across two chunks, and any one of several is enough', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-lines-'));
  const file = path.join(dir, 't.jsonl');
  try {
    // it begins three bytes before the first chunk ends
    fs.writeFileSync(file, `first${'x'.repeat(CHUNK - 8)}across${'y'.repeat(CHUNK)}last`);
    for (const text of ['first', 'across', 'last']) assert.equal(await holdsText(file, [text]), true, text);
    assert.equal(await holdsText(file, ['nowhere', 'last']), true);
    assert.equal(await holdsText(file, ['nowhere', 'lastly']), false);
    fs.writeFileSync(file, '');
    assert.equal(await holdsText(file, ['first']), false);
    await assert.rejects(holdsText(path.join(dir, 'gone.jsonl'), ['first']), { code: 'ENOENT' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
