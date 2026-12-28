// Whether a Claude Code session took a message (a note from another chat whose delivery nobody heard about): its transcript is searched for the
// message's id, and not one record of it is parsed.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { writeTranscript } from './support/claudeTranscriptFixture';

const require = createRequire(import.meta.url);
const { createTranscripts } = require('../electron/harness/claude/transcripts.cjs');

const SID = '00000000-0000-4000-8000-0000000000ce';
const fixture = writeTranscript({ sessionId: SID, turns: 2, toolsPerTurn: 1, resultBytes: 100 });
test.after(() => fixture.done());
const sdk = mock.fn(async () => ({ getSessionMessages: async () => [] }));
const { took } = createTranscripts({ sdk, resumeAt: new Map() }, null).peerReads;
const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const add = (record: object) => fs.appendFileSync(fixture.file, `${JSON.stringify(record)}\n`);

test('a session took a message it holds as a prompt, or one typed while it worked, which has a uuid of its own', async () => {
  assert.equal(await took(SID, id(1)), false);
  add({ type: 'user', message: { role: 'user', content: 'a note' }, uuid: id(1), parentUuid: null });
  assert.equal(await took(SID, id(1)), true);
  add({ type: 'attachment', uuid: id(9), attachment: { type: 'queued_command', prompt: 'a note', source_uuid: id(2) } });
  assert.equal(await took(SID, id(2)), true);
  assert.equal(sdk.mock.callCount(), 0, 'the chat is not read to find one message');
});

test('a message that only waited in the queue, or that another one speaks of, was not taken', async () => {
  add({ type: 'queue-operation', operation: 'enqueue', commandUuid: id(3) });
  add({ type: 'assistant', uuid: id(8), parentUuid: id(4), message: { role: 'assistant', content: `{"uuid":"${id(5)}"}` } });
  for (const n of [3, 4, 5]) assert.equal(await took(SID, id(n)), false, id(n));
});

test('a session without a transcript took nothing, and one that cannot be read is no answer', async () => {
  assert.equal(await took('00000000-0000-4000-8000-0000000000cf', id(1)), false);
  fs.chmodSync(fixture.file, 0o000);
  try {
    await assert.rejects(took(SID, id(1)), { code: 'EACCES' });
  } finally {
    fs.chmodSync(fixture.file, 0o600);
  }
});
