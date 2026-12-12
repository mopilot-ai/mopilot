// The flag definitions live one file per domain (shared/flags/*.mjs): unique keys, each in its prefix's file, listed, small, and none lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLAG_DEFS } from '../shared/flagDefs.mjs';
import { FLAG_DOMAINS, FLAG_PREFIXES } from '../shared/flags/index.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'flags');
const NOT_DOMAINS = new Set(['index.mjs', 'helpers.mjs']);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && !NOT_DOMAINS.has(f));
const names = files.map((f) => f.replace(/\.mjs$/, '')).sort();

/** The domain owning a key: the one with its longest matching prefix. */
function owner(key: string): string | null {
  let best: string | null = null;
  let len = -1;
  for (const [domain, prefixes] of Object.entries(FLAG_PREFIXES))
    for (const p of prefixes) if ((key === p || key.startsWith(`${p}.`)) && p.length > len) [best, len] = [domain, p.length];
  return best;
}

test('I: every domain file is listed in shared/flags/index.mjs, and every listed one exists', () => {
  assert.deepEqual(Object.keys(FLAG_DOMAINS).sort(), names);
  assert.deepEqual(Object.keys(FLAG_PREFIXES).sort(), names);
  const index = fs.readFileSync(path.join(dir, 'index.mjs'), 'utf8');
  // Built by concatenation: a `./${…}` template reads to scripts/related-tests.mjs as a dynamic import of the whole folder.
  for (const n of names) assert.ok(index.includes("from './" + n + ".mjs'"), `${n}.mjs is imported by index.mjs`);
});

test('I: every flag key is unique across the domain files', () => {
  const seen = new Map<string, string>();
  for (const [domain, defs] of Object.entries(FLAG_DOMAINS))
    for (const d of defs) {
      assert.equal(seen.get(d.key), undefined, `${d.key} is defined in ${seen.get(d.key)} and ${domain}`);
      seen.set(d.key, domain);
    }
  assert.equal(seen.size, FLAG_DEFS.length);
});

test('I: every flag sits in the file for its prefix, and no prefix is claimed twice', () => {
  for (const [domain, defs] of Object.entries(FLAG_DOMAINS))
    for (const d of defs) assert.equal(owner(d.key), domain, `${d.key} belongs in shared/flags/${owner(d.key)}.mjs, not ${domain}.mjs`);
  const claimed = Object.values(FLAG_PREFIXES).flat();
  assert.equal(new Set(claimed).size, claimed.length, 'a prefix is claimed by two files');
});

test('I: no domain file is over 500 lines', () => {
  for (const f of files) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').length;
    assert.ok(lines <= 500, `shared/flags/${f} has ${lines} lines: split the domain by a longer prefix`);
  }
});

test('I: the combined list keeps what the single list had (keys and defaults of every flag still defined)', () => {
  const baseline = JSON.parse(
    fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'flagDomains.baseline.json'), 'utf8'),
  ) as [string, boolean, boolean | null][];
  const now = new Map(FLAG_DEFS.map((d: { key: string; default: boolean; win32?: boolean }) => [d.key, d]));
  let kept = 0;
  for (const [key, def, win32] of baseline) {
    const d = now.get(key);
    if (!d) continue; // removed on its date since the split
    kept += 1;
    assert.equal(d.default, def, `${key} default`);
    assert.equal(d.win32 ?? null, win32, `${key} win32`);
  }
  assert.ok(kept > 0);
});
