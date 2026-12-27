// Every native part scripts/package.mjs builds is also built for real by a unit test on a Mac, with no faked compiler.
// The passkeys addon's tests faked clang, so nothing noticed it linked into a gitignored folder a fresh clone lacks, and
// every macOS release failed at that step
// (docs/bug-prevention/notes/edge-states/native-build-from-clean-tree-0-4-7-dogfood-8.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MAC_ONLY } from '../scripts/mac-only-tests.mjs';

export const GUARDS = ['scripts/', 'tests/'];

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const MAC = 'darwin';

test('the native-build inventory checker remains eligible for Linux unit selection', () => {
  assert.equal(MAC_ONLY.test(fs.readFileSync(import.meta.filename, 'utf8')), false);
});

// cargo builds the Rust core; job `rust` of the unit-tests check builds and tests it on macOS and Windows
const BUILT_ELSEWHERE = new Set(['buildCore']);
// what a test passes to replace the real tools, so the call builds nothing
const FAKES = /\b(?:exec|run|platform|publish)\s*:/;

/** The builders package.mjs imports from scripts/build-*.mjs. */
export function packagedBuilders(packageSource: string) {
  const names: string[] = [];
  for (const m of packageSource.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/build-[\w-]+\.mjs['"]/g)) {
    for (const name of m[1].split(',').map((s) => s.trim())) if (/^build[A-Z]\w*$/.test(name)) names.push(name);
  }
  return names;
}

/** The argument text of each call of `name(` (or `module.name(`) in `source`, up to its closing parenthesis. */
function callArguments(source: string, name: string) {
  const calls: string[] = [];
  for (const m of source.matchAll(new RegExp(`(?<!\\w)${name}\\(`, 'g'))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < source.length && depth > 0; i++) depth += source[i] === '(' ? 1 : source[i] === ')' ? -1 : 0;
    calls.push(source.slice(start, i - 1));
  }
  return calls;
}

/** Whether a test's source builds `builder` for real on a Mac: it is a macOS test, and one call fakes no tool. */
export function buildsForReal(source: string, builder: string) {
  if (!MAC_ONLY.test(source)) return false;
  // sage-mcp's real build goes through ensureSageMcp, which builds it when it is missing or stale
  const names = [builder, builder.replace(/^build/, 'ensure')];
  return names.some((name) => callArguments(source, name).some((args) => !FAKES.test(args)));
}

test('the checker: a macOS test with a call that fakes no tool builds for real', () => {
  const mac = `const skip = process.platform !== '${MAC}';\n`;
  assert.equal(buildsForReal(`${mac}buildThing({ out, log: () => {} });`, 'buildThing'), true);
  assert.equal(buildsForReal(`${mac}ensureThing({ log: f(x) });`, 'buildThing'), true);
  assert.equal(buildsForReal(`${mac}buildThing({ out, exec: fake, log: g() });`, 'buildThing'), false, 'a faked compiler');
  assert.equal(buildsForReal(`${mac}buildThing({ platform: 'darwin' });`, 'buildThing'), false, 'a faked platform');
  assert.equal(buildsForReal('buildThing({ out });', 'buildThing'), false, 'not run on the macOS job');
  assert.equal(buildsForReal(`${mac}m.buildThing({ out });`, 'buildThing'), true, 'through the module');
  assert.equal(buildsForReal(`${mac}rebuildThing({ out });`, 'buildThing'), false, 'another function');
  assert.deepEqual(
    packagedBuilders(
      "import { a } from './x.mjs';\nimport { ADDON, buildCore } from './build-core.mjs';\nimport { buildB } from './build-b.mjs';",
    ),
    ['buildCore', 'buildB'],
  );
});

test('every native part the macOS package builds has a real build in a unit test on a Mac', () => {
  const builders = packagedBuilders(read('scripts/package.mjs'));
  assert.ok(builders.includes('buildPasskeys') && builders.length >= 5, `package.mjs builders: ${builders.join(', ')}`);
  const tests = fs
    .readdirSync(path.join(root, 'tests'))
    .filter((f) => /\.test\.ts$/.test(f))
    .map((f) => read(`tests/${f}`));
  const missing = builders.filter((b) => !BUILT_ELSEWHERE.has(b) && !tests.some((source) => buildsForReal(source, b)));
  assert.deepEqual(missing, [], 'add a test that builds each of these for real, skipped off macOS (see tests/buildPasskeys.test.ts)');
});
