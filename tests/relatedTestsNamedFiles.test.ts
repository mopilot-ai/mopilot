// A changed file the graph does not read itself (Swift, a page, a listing's text) selects the tests that name it or its folder (#6730).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedFiles, relatedTests, reverseGraph } from '../scripts/related-tests.mjs';
import { parseCoverageArgs } from '../scripts/focused-unit-coverage.mjs';

const SWIFT = 'mobile/modules/surface/ios/Surface.swift';
function repo(t: { after: (fn: () => void) => void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'named-files-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files: Record<string, string> = {
    '.c8rc.json': JSON.stringify({ include: ['src/**'] }),
    'README.md': 'nothing names this',
    'src/a.ts': 'export const a = 1;',
    [SWIFT]: 'final class Surface {}',
    'mobile/store/notes.txt': 'words for the store',
    'mobile/package.json': '{}',
    'mobile/node_modules/pkg/index.js': '',
    'shared/list.json': '[]',
    'tests/a.test.ts': "import { a } from '../src/a.ts';",
    'tests/surface.test.ts': "const dir = new URL('../mobile/modules/surface/ios/', import.meta.url);\nread(dir, 'Surface.swift');",
    'tests/notes.test.ts': "read('mobile/store/notes.txt');",
    'tests/list.test.ts': "import list from '../shared/list.json';",
    'tests/installed.test.ts': "path.join(ROOT, 'mobile/node_modules');",
    // a helper of many tests names a folder to load the modules in it, not to read what lies beside them
    'tests/support/stubs.ts': "const DIR = join(ROOT, 'electron', 'lib');",
    'electron/lib/list.json': '{}',
    'electron/lib/b.cjs': '',
    'tests/stubbed.test.ts': "import './support/stubs.ts';",
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}
/** A git whose branch changed `files`. */
const changing =
  (...files: string[]) =>
  (args: string[]) =>
    args[0] === 'merge-base' ? 'mb\n' : args[0] === 'diff' ? `${files.join('\n')}\n` : '';

test('Swift, text and data select the tests that name them, or the folder they are in', (t) => {
  const users = reverseGraph(repo(t));
  const chosen = (...files: string[]) => relatedTests(changedFiles('main', changing(...files), users), users);
  assert.deepEqual(chosen(SWIFT), ['tests/surface.test.ts']);
  assert.deepEqual(chosen('mobile/store/notes.txt', 'shared/list.json', 'src/a.ts'), [
    'tests/a.test.ts',
    'tests/list.test.ts',
    'tests/notes.test.ts',
  ]);
  assert.deepEqual(changedFiles('main', changing('README.md'), users), [], 'a file nothing names is left to the guards');
  assert.deepEqual(chosen('electron/lib/b.cjs'), ['tests/stubbed.test.ts']);
  assert.deepEqual(chosen('electron/lib/list.json'), []);
});

test("the pull request's check runs them, and nothing for a file that no test names", (t) => {
  const dir = repo(t);
  const plan = (...files: string[]) => parseCoverageArgs(['--changed=main', '--related'], dir, changing(...files));
  assert.deepEqual(plan(SWIFT).files, ['tests/surface.test.ts']);
  assert.equal(plan('README.md').nothingToRun, true);
});

test('a folder of installed packages stands for the package.json that installs it, so every job builds one graph', (t) => {
  const users = reverseGraph(repo(t));
  assert.deepEqual(
    [...users.keys()].filter((f) => f.includes('node_modules')),
    [],
  );
  assert.deepEqual([...users.get('mobile/package.json')!], ['tests/installed.test.ts']);
});

test("the phone's Swift selects the test that reads it, which first failed on main after #6656", () => {
  const users = reverseGraph();
  const file = 'mobile/modules/mopilot-chat-surface/ios/ChatSurfaceModule.swift';
  assert.ok(relatedTests(changedFiles('main', changing(file), users), users).includes('tests/phoneChatSurfaceNative.test.ts'));
});
