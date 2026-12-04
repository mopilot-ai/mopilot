// The phone and what the Mac says to it ask for an update in one sentence (shared/compat.mjs updateLine, docs/compatibility.md#what-a-person-sees): no literal copy of it, so a capability gap and a version floor read alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const GUARDS = ['mobile/src/', 'electron/remote/'];

/** Translated catalogues hold the sentence as text, one language each. */
const CATALOGUE = /\/i18n\/locales\//;

test('no source spells out “Update MoPilot on …”', () => {
  const found: string[] = [];
  for (const root of ['mobile/src', 'electron/remote'])
    for (const file of fs.readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      const full = path.posix.join(root, file);
      if (!/\.(cjs|mjs|ts|tsx)$/.test(full) || CATALOGUE.test(full)) continue;
      if (/Update MoPilot on /.test(fs.readFileSync(full, 'utf8'))) found.push(full);
    }
  assert.deepEqual(found, [], 'build the sentence with updateLine from shared/compat.mjs');
});
