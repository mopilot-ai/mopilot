// electron/harness/admission.cjs emailOf: the account email a harness's quirks read from the agent's own files, kept on its
// admitted entry (the picker's account row), read at most every 30 s, and never a failure of the list.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { Admission, binStamp } = require('../electron/harness/admission.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admission-email-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const BIN = path.join(dir, 'agy');
fs.writeFileSync(BIN, '#!/bin/sh\n');

function admission(accountEmail: unknown, state = 'admitted') {
  let at = 1_000;
  const a = new Admission({
    ids: ['agy'],
    file: path.join(dir, `${Math.random()}.json`),
    quirks: () => ({ label: 'Antigravity', bins: ['agy'], accountEmail }),
    resolveBin: () => BIN,
    env: () => ({}),
    tools: {},
    dataDir: dir,
    now: () => at,
  });
  a.cache.agy = { state, reason: null, version: '1', stamp: binStamp(BIN), catalog: null };
  return { a, tick: (ms: number) => (at += ms) };
}

test('an admitted harness carries the email its quirks read; one that reads none, or is not admitted, carries none', () => {
  assert.equal(admission(() => 'dana@x.co').a.list()[0].email, 'dana@x.co');
  assert.equal('email' in admission(() => null).a.list()[0], false);
  assert.equal('email' in admission(undefined).a.list()[0], false);
  assert.equal('email' in admission(() => 'dana@x.co', 'signin').a.list()[0], false);
});

test('the read is kept for 30 s and then made again; a failing read is no email, never an error', () => {
  let reads = 0;
  const { a, tick } = admission(() => (reads++, `r${reads}@x.co`));
  assert.equal(a.list()[0].email, 'r1@x.co');
  tick(29_000);
  assert.equal(a.list()[0].email, 'r1@x.co');
  assert.equal(reads, 1);
  tick(2_000);
  assert.equal(a.list()[0].email, 'r2@x.co');
  const bad = admission(() => {
    throw new Error('unreadable');
  });
  assert.equal('email' in bad.a.list()[0], false);
});
