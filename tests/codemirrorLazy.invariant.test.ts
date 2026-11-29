// The Files pane's CodeMirror editor stays out of the app's first paint: only files/editor/ imports CodeMirror, and the rest of the app reaches that folder through import() (or for types alone).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const EDITOR = path.join(ROOT, 'src/components/panels/files/editor');
const files = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(m?[jt]sx?)$/.test(e.name) ? [path.join(dir, e.name)] : []));

/** Each static import or re-export (not `import type`, not `import()`) in `source`: what it names. */
const staticImports = (source: string) =>
  [...source.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

test('I: outside files/editor/, nothing imports CodeMirror or the editor folder statically', () => {
  const outside = [...files(path.join(ROOT, 'src')), ...files(path.join(ROOT, 'shared'))].filter((f) => !f.startsWith(EDITOR));
  assert.ok(outside.length > 100, 'the sources were found');
  const offenders: string[] = [];
  for (const file of outside)
    for (const spec of staticImports(fs.readFileSync(file, 'utf8'))) {
      const resolved = spec.startsWith('.') ? path.resolve(path.dirname(file), spec) : '';
      if (/^@(codemirror|lezer)\//.test(spec) || resolved.startsWith(EDITOR))
        offenders.push(`${path.relative(ROOT, file)} imports ${spec}`);
    }
  assert.deepEqual(offenders, [], 'load the editor with import() (FileCode.tsx’s editorLoader)');
});

test('I: the guard sees static imports and lets type imports and import() through', () => {
  assert.deepEqual(
    staticImports(
      [
        "import { EditorView } from '@codemirror/view';",
        "import type { CodeEditor } from './editor/codeEditor';",
        "export { x } from './editor/x';",
        "import './side-effect';",
        "const m = import('./editor/codeEditor');",
      ].join('\n'),
    ),
    ['@codemirror/view', './editor/x', './side-effect'],
  );
  assert.ok(files(EDITOR).length >= 5, 'the editor folder was found');
});
