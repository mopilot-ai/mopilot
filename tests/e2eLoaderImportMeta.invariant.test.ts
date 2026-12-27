// Playwright loads a spec, and every module the spec reaches, as CommonJS, where `import.meta` is a syntax error that stops the whole run before its first test. A fixture that needs its own folder reads it from process.argv[1] (a program) or __dirname.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const GUARDS = ['tests/e2e/', 'shared/', 'scripts/'];

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'tests/e2e');
const STATIC_IMPORT = /(?:^|\n)\s*(?:import|export)\s[^;'"]*?from\s+['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s+['"](\.[^'"]+)['"]/g;
const TYPE_ONLY = /(?:^|\n)\s*(?:import|export)\s+type\s[^;'"]*?from\s+['"]\.[^'"]+['"]/g;
const COMMENT = /\/\*[\s\S]*?\*\/|(?:^|[^:'"`])\/\/[^\n]*/g;

const resolveModule = (from: string, spec: string) => {
  const base = path.resolve(path.dirname(from), spec);
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.cjs`].find((f) => /\.\w+$/.test(f) && existsSync(f));
};

/** Every module `entry` loads as it starts, itself included, with the import that first reached each. */
export function loadedBy(entry: string, read = (file: string) => readFileSync(file, 'utf8'), resolve = resolveModule) {
  const reached = new Map<string, string | null>([[entry, null]]);
  for (const file of reached.keys()) {
    if (!/\.(?:ts|tsx|mjs)$/.test(file)) continue;
    for (const [, named, bare] of read(file).replace(TYPE_ONLY, '').matchAll(STATIC_IMPORT)) {
      const next = resolve(file, named ?? bare);
      if (next && !reached.has(next)) reached.set(next, file);
    }
  }
  return reached;
}

export const readsImportMeta = (source: string) => source.replace(COMMENT, '').includes('import.meta');

test('the scan follows value imports only, and reads code, not comments', () => {
  const files: Record<string, string> = {
    '/a.spec.ts': "import { x } from './b.mjs';\nimport type { T } from './types';\nimport './c.mjs';\n",
    '/b.mjs': "import { y } from './d.mjs';\n",
    '/c.mjs': '',
    '/d.mjs': 'export const here = import.meta.dirname;\n',
  };
  const reached = loadedBy(
    '/a.spec.ts',
    (f) => files[f],
    (from, spec) => path.posix.join(path.posix.dirname(from), spec),
  );
  assert.deepEqual([...reached.keys()], ['/a.spec.ts', '/b.mjs', '/c.mjs', '/d.mjs']);
  assert.equal(reached.get('/d.mjs'), '/b.mjs');
  assert.equal(readsImportMeta(files['/d.mjs']), true);
  assert.equal(readsImportMeta('// import.meta is not read here\n/* nor import.meta there */\n'), false);
});

test('no module a spec loads reads import.meta', () => {
  const specs = readdirSync(DIR).filter((f) => f.endsWith('.spec.ts'));
  assert.ok(specs.length > 100, 'the specs were found');
  const offenders = new Set<string>();
  for (const spec of specs) {
    const reached = loadedBy(path.join(DIR, spec));
    for (const [file, by] of reached)
      if (/\.(?:mjs|ts|tsx)$/.test(file) && readsImportMeta(readFileSync(file, 'utf8')))
        offenders.add(`${path.relative(ROOT, file)} (loaded by ${by ? path.relative(ROOT, by) : 'Playwright'})`);
  }
  assert.deepEqual([...offenders], [], 'Playwright loads these as CommonJS: find the folder without import.meta');
});
