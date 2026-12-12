// The Orca code behind the worktree flow is listed, licensed and kept apart: every vendored file is in the manifest with its source and blob, every listed file exists, and the MIT notice ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const vendor = fileURLToPath(new URL('../shared/vendor/orca-worktrees/', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8'));

test('the manifest and the vendor folder agree', () => {
  assert.equal(manifest.licence, 'MIT');
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  const present = fs.readdirSync(vendor).filter((f) => f.endsWith('.mjs'));
  assert.deepEqual(manifest.files.map((f: any) => f.path).sort(), present.sort());
  for (const file of manifest.files) {
    assert.ok(file.from.startsWith('src/'), file.path);
    assert.match(file.blob, /^[0-9a-f]{40}$/, file.path);
    assert.ok(file.change, file.path);
    assert.match(fs.readFileSync(path.join(vendor, file.path), 'utf8').split('\n')[0], /Copied from Orca \(MIT/);
  }
});

test('the MIT notice ships with the copied code', () => {
  const notice = fs.readFileSync(path.join(vendor, 'LICENSE-ORCA'), 'utf8');
  assert.match(notice, /MIT License/);
  assert.match(notice, /Copyright \(c\) 2026 Lovecast Inc\./);
  assert.match(fs.readFileSync(path.join(vendor, 'README.md'), 'utf8'), new RegExp(manifest.commit));
});
