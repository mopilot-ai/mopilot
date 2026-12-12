// Orca's Linux computer-use runtime stays a listed, licensed, byte-for-byte copy: every vendored file has a row in
// ORCA_FILES.md with the blob it came from, every row has its file, the MIT notice ships, and only the bridge's one
// runner names the runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestProblems, manifestRows } from './phoneVendorGuard.invariant.test.ts';

export const GUARDS = ['native/linux-helper/'];

const root = fileURLToPath(new URL('../', import.meta.url));
const bridge = path.join(root, 'native/linux-helper');
const vendor = path.join(bridge, 'vendor/orca');
const rows = () => manifestRows(readFileSync(path.join(vendor, 'ORCA_FILES.md'), 'utf8'));
const files = () =>
  readdirSync(vendor, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && !d.parentPath.includes('__pycache__'))
    .map((d) => path.relative(vendor, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
    .filter((f) => f !== 'ORCA_FILES.md');
/** git's id of a file's content. */
const blobOf = (data: Buffer) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');

test('the manifest and the vendor folder agree', () => {
  assert.deepEqual(manifestProblems(rows(), files()), []);
});

test('every copy is byte for byte the Orca blob its row names, from one commit', () => {
  const commits = new Set<string>();
  for (const [file, , commit, blob, changes, licence] of rows()) {
    commits.add(commit);
    assert.match(changes, /^(none|renamed)$/, file);
    assert.equal(licence, 'MIT (Lovecast Inc.)', file);
    assert.equal(blobOf(readFileSync(path.join(vendor, file))), blob, file);
  }
  assert.deepEqual([...commits], ['175cc6785d17d9c84c7d4eb908a2c77c85078c34']);
});

test('the MIT notice ships with the copy', () => {
  const notice = readFileSync(path.join(vendor, 'LICENSE-ORCA.md'), 'utf8');
  assert.match(notice, /MIT License/);
  assert.match(notice, /Copyright \(c\) 2026 Lovecast Inc\./);
  assert.match(notice, /Permission is hereby granted/);
});

test('only the bridge’s runner names the runtime, and it names no operation but the four reads', () => {
  const sources = readdirSync(bridge).filter((f) => f.endsWith('.mjs'));
  const naming = sources.filter((f) => readFileSync(path.join(bridge, f), 'utf8').includes("'runtime.py'"));
  assert.deepEqual(naming, ['orcaRuntime.mjs']);
  const runner = readFileSync(path.join(bridge, 'orcaRuntime.mjs'), 'utf8');
  assert.deepEqual([...runner.matchAll(/tool: '([a-z_]+)'/g)].map((m) => m[1]).sort(), [
    'get_app_state',
    'handshake',
    'list_apps',
    'list_windows',
  ]);
});
