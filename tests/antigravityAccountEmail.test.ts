// electron/harness/quirks/antigravityAccount.cjs: agy's account email from the tail of its newest ACP server logs, best effort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { readEmail, TAIL_BYTES } = require('../electron/harness/quirks/antigravityAccount.cjs');
const quirks = require('../electron/harness/quirks/index.cjs');

const line = (email: string) => `I0101 applyAuthResult: email=${email}, tier=free\n`;

function home(t: { after: (fn: () => void) => void }) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-home-'));
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  const dir = path.join(h, '.gemini', 'antigravity-cli', 'log');
  fs.mkdirSync(dir, { recursive: true });
  const put = (name: string, text: string, ageSec: number) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    const at = new Date(Date.now() - ageSec * 1000);
    fs.utimesSync(file, at, at);
  };
  return { h, dir, put };
}

test('the newest log names the account; the last sign-in in it wins', (t) => {
  const { h, put } = home(t);
  put('acp-server-old.log', line('old@x.co'), 100);
  put('acp-server-new.log', line('first@x.co') + 'noise\n' + line('last@x.co'), 10);
  put('other.log', line('other@x.co'), 1);
  assert.equal(readEmail({ home: h }), 'last@x.co');
});

test('a newer log without a sign-in falls back to an older one; none names one: null', (t) => {
  const { h, put } = home(t);
  put('acp-server-a.log', line('older@x.co'), 100);
  put('acp-server-b.log', 'nothing here\n', 10);
  assert.equal(readEmail({ home: h }), 'older@x.co');
  put('acp-server-a.log', 'nothing either\n', 100);
  assert.equal(readEmail({ home: h }), null);
});

test('only the newest few logs are read', (t) => {
  const { h, put } = home(t);
  put('acp-server-1.log', line('ancient@x.co'), 400);
  for (const [i, n] of ['2', '3', '4'].entries()) put(`acp-server-${n}.log`, 'x\n', 30 - i);
  assert.equal(readEmail({ home: h }), null);
});

test('only the tail of a log is read: a sign-in before it is not seen', (t) => {
  const { h, put } = home(t);
  put('acp-server-big.log', line('early@x.co') + 'x'.repeat(TAIL_BYTES + 10), 5);
  assert.equal(readEmail({ home: h }), null);
  put('acp-server-big.log', 'x'.repeat(TAIL_BYTES + 10) + line('late@x.co'), 5);
  assert.equal(readEmail({ home: h }), 'late@x.co');
});

test('a missing folder or an unreadable log is no email, never an error', (t) => {
  assert.equal(readEmail({ home: path.join(os.tmpdir(), 'agy-no-such-home') }), null);
  const { h, dir, put } = home(t);
  fs.mkdirSync(path.join(dir, 'acp-server-dir.log'));
  assert.equal(readEmail({ home: h }), null);
  put('acp-server-ok.log', line('ok@x.co'), 50);
  assert.equal(readEmail({ home: h }), 'ok@x.co');
  // the default home is read without throwing
  assert.ok([null, 'string'].includes(readEmail() === null ? null : typeof readEmail()));
});

test('the Antigravity quirks offer the reader, and validation wants a function for it', () => {
  const q = quirks.quirks('antigravity');
  assert.equal(typeof q.accountEmail, 'function');
  assert.deepEqual(quirks.validate(q), []);
  assert.ok(quirks.validate({ ...q, accountEmail: 'x' }).includes('accountEmail'));
});
