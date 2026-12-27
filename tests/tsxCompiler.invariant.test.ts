// One compiler for every .tsx a unit test loads (tests/support/register.ts compileTsx): the shards' coverage of a file cannot be merged
// from two compilations of it (scripts/raw-coverage.mjs unpackRaw), and that is found out only after every shard has run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { treeFiles } from '../scripts/source-tree.mjs';

test('no test hands Node its own compilation of a component: register.ts compiles them all', () => {
  const compilers = treeFiles('tests', /\.tsx?$/).filter((file) => {
    const text = readFileSync(file, 'utf8');
    // without a source map the result counts for no file's coverage (a fragment under a name of its own)
    return /\bregisterHooks\(/.test(text) && /\bsourcemap: true\b/.test(text);
  });
  // store-harness.ts compiles src/store/devHooks.ts alone, a .ts no other test loads through a compiler
  assert.deepEqual(
    compilers.sort(),
    ['tests/support/register.ts', 'tests/support/store-harness.ts'],
    'stub imports with a resolve hook and leave compiling to register.ts, as tests/support/codex-settings-kit.ts does',
  );
});
