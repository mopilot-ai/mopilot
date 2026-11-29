// The language server protocol's stdio framing (electron/platform/lsp/framing.cjs): messages split anywhere, several in one chunk, multi-byte text counted in bytes, and a stream that stops making sense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { frame, createReader, MAX_HEADER_BYTES } = require('../electron/platform/lsp/framing.cjs');

const reader = (maxBytes?: number) => {
  const got: string[] = [];
  const errors: string[] = [];
  const r = createReader({ onMessage: (m: string) => got.push(m), onError: (e: string) => errors.push(e), maxBytes });
  return { r, got, errors };
};

test('a message is framed by its length in bytes, and read back however the pipe splits it', () => {
  const json = JSON.stringify({ jsonrpc: '2.0', method: 'x', params: { text: 'héllo 😀' } });
  const framed: Buffer = frame(json);
  assert.match(framed.toString('utf8'), new RegExp(`^Content-Length: ${Buffer.byteLength(json)}\\r\\n\\r\\n`));
  const { r, got, errors } = reader();
  // byte by byte, through the multi-byte characters
  for (const b of framed) r.push(Buffer.from([b]));
  assert.deepEqual(got, [json]);
  // two messages and the start of a third in one chunk
  const two = Buffer.concat([frame('{"a":1}'), frame('{"b":2}'), frame('{"c":3}').subarray(0, 10)]);
  r.push(two);
  assert.deepEqual(got.slice(1), ['{"a":1}', '{"b":2}']);
  r.push(frame('{"c":3}').subarray(10));
  assert.deepEqual(got.slice(3), ['{"c":3}']);
  // other headers, any case
  r.push(Buffer.from('content-type: application/vscode-jsonrpc\r\nCONTENT-LENGTH: 2\r\n\r\n{}'));
  assert.equal(got.at(-1), '{}');
  assert.deepEqual(errors, []);
});

test('a header with no length, a length past the limit, or a header that never ends breaks the stream once', () => {
  const none = reader();
  none.r.push(Buffer.from('X-Thing: 1\r\n\r\n{}'));
  none.r.push(frame('{}'));
  assert.deepEqual([none.got, none.errors], [[], ['The language server sent a message with no Content-Length']]);
  const big = reader(10);
  big.r.push(frame('{"long":"enough"}'));
  assert.deepEqual(big.errors, ['The language server sent a message of 17 bytes, past the 10-byte limit']);
  const endless = reader();
  endless.r.push(Buffer.alloc(MAX_HEADER_BYTES + 1, 65));
  assert.deepEqual(endless.errors, ['The language server sent a header with no end']);
  const short = reader();
  short.r.push(Buffer.from('Content-Length: 5\r\n'));
  assert.deepEqual([short.got, short.errors], [[], []], 'a header still arriving waits');
});
