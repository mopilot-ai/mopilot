// What the light entry (src/launch.ts) loads before it has the interface's language holds no interface text: a text read while its module loads would stay English in every language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { wrapInterfaceText } from '../scripts/i18n/transform.mjs';

export const GUARDS = ['src/'];

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** The modules under src/ that load with `entry`: its static imports and theirs, not types, styles or `import()`. */
function loadedWith(entry: string) {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { moduleRequest, entries } of parseSync(file, read(file)).module.staticImports) {
      if (!moduleRequest.value.startsWith('.') || (entries.length && entries.every((e) => e.isType))) continue;
      const base = path.posix.join(path.posix.dirname(file), moduleRequest.value);
      const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(path.join(root, f)));
      if (found?.startsWith('src/')) visit(found);
    }
  };
  visit(entry);
  return [...seen];
}

const ENTRY = 'src/launch.ts';

test('no module that loads before the language has interface text', () => {
  const modules = loadedWith(ENTRY);
  assert.ok(modules.includes('src/lib/momoAccess.ts'), 'the walk follows the entry');
  assert.ok(!modules.includes('src/main.tsx'), 'the app loads after the language');
  // the entry's own text is read when a start failed, not while it loads; the lookups are not text
  const own = [ENTRY, 'src/lib/i18n.ts'];
  const withText = modules.filter((file) => !own.includes(file) && wrapInterfaceText(read(file), file).code !== read(file));
  assert.deepEqual(withText, []);
});
