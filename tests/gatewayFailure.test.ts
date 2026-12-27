// electron/gateway/failure.cjs: why a gateway server did not start, in plain words a person can act on — never a raw
// error code, a stack or a path. Command not found (naming the command), not allowed to run it, refused (it needs
// sign-in), ended at once (its own last line, keys hidden and cut), took too long, could not connect, or a generic
// catch-all for each transport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { failureOf, lastLineOf } = require('../electron/gateway/failure.cjs');

const stdio = { type: 'stdio', command: 'notes-server' };
const http = { type: 'http' };

test('failureOf (stdio): command not found names the command; not allowed to run it for EACCES/EPERM; a code read from error.cause.code counts too', () => {
  assert.equal(failureOf({ code: 'ENOENT' }, stdio), 'Command not found: notes-server');
  assert.equal(failureOf({ code: 'EACCES' }, stdio), 'Not allowed to run notes-server');
  assert.equal(failureOf({ code: 'EPERM' }, stdio), 'Not allowed to run notes-server');
  assert.equal(failureOf({ cause: { code: 'ENOENT' } }, stdio), 'Command not found: notes-server');
  // a very long command name is cut, never the whole path
  const long = { type: 'stdio', command: '/a/very/long/path/to/a/command/that/goes/on/and/on/and/on/and/on' };
  assert.match(failureOf({ code: 'ENOENT' }, long), /^Command not found: .{1,41}$/);
  // a launch with no command name at all still says something, never "undefined"
  assert.equal(failureOf({ code: 'ENOENT' }, { type: 'stdio' }), 'Command not found: ');
});

test('failureOf: a refused address (401/403) needs sign-in on either transport; ENOENT/EACCES on http fall through to the generic reply', () => {
  assert.equal(failureOf({ code: 401 }, http), 'Refused: it needs sign-in');
  assert.equal(failureOf({ code: 403 }, stdio), 'Refused: it needs sign-in');
  assert.equal(failureOf({ code: 'ENOENT' }, http), 'It did not accept the connection');
});

test('failureOf: the SDK’s own connection-closed code on stdio says "Ended at once", with the last line if the error carried one; on http it is the generic reply instead', () => {
  assert.equal(failureOf({ code: -32000 }, stdio), 'Ended at once');
  assert.equal(failureOf({ code: -32000, lastLine: 'it gave up' }, stdio), 'Ended at once: it gave up');
  assert.equal(failureOf({ code: -32000 }, http), 'It did not accept the connection');
});

test('failureOf: the SDK’s request-timeout code on either transport says it took too long', () => {
  assert.equal(failureOf({ code: -32001 }, stdio), 'Took too long to answer');
  assert.equal(failureOf({ code: -32001 }, http), 'Took too long to answer');
});

test('failureOf: a network code (unreachable, reset, expired certificate…) says only "Could not connect"; a bare fetch failure on http says the same; an unknown error is the transport’s own generic reply', () => {
  for (const code of [
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ETIMEDOUT',
    'CERT_HAS_EXPIRED',
  ])
    assert.equal(failureOf({ code }, http), 'Could not connect');
  assert.equal(failureOf(new TypeError('fetch failed'), http), 'Could not connect');
  assert.equal(failureOf(new Error('fetch failed'), stdio), 'It did not start');
  assert.equal(failureOf(new Error('something else'), http), 'It did not accept the connection');
  assert.equal(failureOf(null, stdio), 'It did not start');
  assert.equal(failureOf(undefined, http), 'It did not accept the connection');
});

test('lastLineOf: the last non-empty line, ANSI escapes stripped, keys hidden, cut to 100 characters; no output is an empty line', () => {
  assert.equal(lastLineOf(''), '');
  assert.equal(lastLineOf('\n\n  \n'), '');
  assert.equal(lastLineOf('first line\nsecond line\n'), 'second line');
  assert.equal(lastLineOf('\u001b[31mred error\u001b[0m\n'), 'red error');
  assert.equal(lastLineOf('line one\napi_key=SECRET123VALUEHERE failed\n'), 'api_key=••• failed');
  const long = 'x'.repeat(150);
  const cut = lastLineOf(long);
  assert.ok(cut.length <= 100 && cut.endsWith('…'));
});
