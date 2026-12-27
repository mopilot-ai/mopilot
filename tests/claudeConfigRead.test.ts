// A login's .claude.json (electron/harness/claude/loginReader.cjs readConfigFile): parsed once until its file changes, however often it is asked for (#6575).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useFakeFs } from './support/ports/fs.ts';

const { readConfigFile } = createRequire(import.meta.url)('../electron/harness/claude/loginReader.cjs');

test('a config is parsed once until its file changes, and a missing or half-written one names nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude.json');
  let reads = 0;
  useFakeFs(t, { readFileSync: (...args: Parameters<typeof fs.readFileSync>) => (reads++, fs.readFileSync(...args)) });
  assert.equal(readConfigFile(file), null);

  fs.writeFileSync(file, '{"a":1}');
  const first = readConfigFile(file);
  assert.deepEqual(first, { a: 1 });
  for (let i = 0; i < 100; i++) assert.equal(readConfigFile(file), first);
  assert.equal(reads, 1);
  assert.throws(() => (first.a = 2), TypeError, 'every caller holds the same one');

  // replaced by another file of the same size, as the CLI writes it
  const next = path.join(dir, 'next');
  fs.writeFileSync(next, '{"a":2}');
  fs.renameSync(next, file);
  assert.deepEqual(readConfigFile(file), { a: 2 });

  fs.writeFileSync(file, '{"a":');
  assert.equal(readConfigFile(file), null);
  fs.writeFileSync(file, '{"a":3}');
  assert.deepEqual(readConfigFile(file), { a: 3 });
  fs.rmSync(file);
  assert.equal(readConfigFile(file), null);
});
