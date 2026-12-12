// What voice chat says when it can't go on (src/session/voiceText.ts): realtime errors in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanError, VOICE_CONNECT_MS, VOICE_NO_ANSWER } from '../src/session/voiceText.ts';

test('realtime errors read without IPC wrappers or JSON', () => {
  assert.equal(cleanError("Error invoking remote method 'speech:conversation': Error: model not found"), 'model not found');
  assert.equal(cleanError("Error invoking remote method 'speech:conversation': no auth"), 'no auth');
  assert.equal(cleanError('{"error":{"message":"rate limited"}}'), 'rate limited');
  assert.equal(cleanError('{"other":1}'), '{"other":1}');
  assert.equal(cleanError('first line\nstack'), 'first line');
});

test('a call waits a bounded time for its answer, and the line says what to do', () => {
  assert.equal(VOICE_CONNECT_MS, 20_000);
  assert.match(VOICE_NO_ANSWER, /Try again/);
});
