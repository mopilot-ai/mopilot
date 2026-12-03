// The notices' inventories on small trees: renderer imports, license files, platform packages and the Rust crate record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { recorder, tempDir } from './support/scripts-shared-cli.ts';
import {
  bundledImports,
  byName,
  leftOut,
  noticeFiles,
  packageTexts,
  shippedPackages,
  table,
  textSections,
  unique,
} from '../scripts/third-party-shipped.mjs';
import { crateEntries, lockedCrates, recordedCrates, refreshCrates } from '../scripts/third-party-crates.mjs';

const gen = await import('../scripts/gen-third-party.mjs');

const tree = (files: Record<string, string>) => {
  const root = tempDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
};

test('the bundle imports are the npm names the sources load, type-only imports and declarations aside', () => {
  const root = tree({
    'src/a.tsx': "import React from 'react';\nimport type { X } from 'only-types';\nexport type { Y } from 'also-types';\nimport './b';",
    'src/deep/b.css': "@import 'katex/dist/katex.css';\n@import url('./local.css');",
    'src/c.d.ts': "import 'declared';",
    'src/node_modules/x.ts': "import 'nested';",
    'src/readme.md': "import 'prose';",
  });
  assert.deepEqual(bundledImports(root), ['katex', 'react']);
});

test('left-out and not-bundled packages are cut, with their platform builds', () => {
  assert.equal(leftOut('node_modules/@vscode/ripgrep-linux-x64'), true);
  assert.equal(leftOut('node_modules/@vscode/ripgrep'), false);
  assert.equal(leftOut('node_modules/a/node_modules/@napi-rs/canvas', ['@napi-rs/canvas']), true);
  assert.equal(leftOut('node_modules/@napi-rs/canvas-darwin-arm64', ['@napi-rs/canvas']), true);
  assert.equal(leftOut('node_modules/@napi-rs/canvasser', ['@napi-rs/canvas']), false);
});

test('shipped packages join production dependencies and what the renderer imports, once each', () => {
  const packages = {
    'node_modules/prod': { version: '1.0.0', dependencies: { shared: '1', raster: '1' } },
    'node_modules/shared': { version: '1.0.0' },
    'node_modules/raster': { version: '1.0.0' },
    'node_modules/view': { version: '2.0.0', dev: true, dependencies: { shared: '1' } },
    'node_modules/tool': { version: '3.0.0', dev: true },
  };
  const root = tree({ 'src/a.ts': "import 'view';\nimport 'prod';\nimport 'unlocked';" });
  const found = shippedPackages({
    packages,
    manifest: { dependencies: { prod: '1' } },
    root,
    notBundled: ['raster'],
    closure: gen.closure,
  });
  assert.deepEqual(
    found.map((p: any) => p.name),
    ['prod', 'shared', 'view'],
  );
  assert.deepEqual(shippedPackages({ packages: {}, manifest: {}, root: tempDir(), closure: gen.closure }), []);
});

test('license files are read by name, and a platform package is listed without reading its folder', () => {
  const root = tree({
    'node_modules/a/package.json': '{"author":"Ann"}',
    'node_modules/a/LICENSE': 'Terms of a  \r\n',
    'node_modules/a/NOTICE.md': 'Notice ```` of a',
    'node_modules/a/license.js': 'code',
    'node_modules/a/README.md': 'readme',
    'node_modules/b/package.json': '{"author":{"name":"Bo"}}',
    'node_modules/c/package.json': '{}',
    'node_modules/c/LICENCE': 'Terms of a',
    'node_modules/d/package.json': '{"author":{}}',
  });
  assert.deepEqual(
    noticeFiles(path.join(root, 'node_modules/a')).map((f) => f.file),
    ['LICENSE', 'NOTICE.md'],
  );
  const p = (name: string, extra = {}) => ({ key: `node_modules/${name}`, name, version: '1', license: 'MIT', ...extra });
  const list = packageTexts(
    root,
    [p('a'), p('b'), p('c', { license: undefined }), p('d'), p('e', { os: ['linux'] }), p('f', { cpu: ['x64'] })],
    new Set(['node_modules/c/LICENCE']),
  );
  assert.deepEqual(
    list.map((x: any) => [x.files.length, x.carries, x.author, x.platform]),
    [
      [2, true, 'Ann', undefined],
      [0, false, 'Bo', undefined],
      [0, true, '', undefined],
      [0, false, '', undefined],
      [0, undefined, undefined, true],
      [0, undefined, undefined, true],
    ],
  );
  const text = textSections([...list, { ...p('g', { license: undefined }), files: [], carries: false, author: '' }]).join('\n');
  assert.ok(text.includes('#### `a@1` LICENSE\n\n```text\nTerms of a\n```'));
  assert.ok(text.includes('`````text\nNotice ```` of a\n`````'));
  assert.ok(text.includes('- `b@1`: MIT, Bo\n- `d@1`: MIT\n- `g@1`: not stated'));
  assert.deepEqual(textSections([{ ...p('h'), files: [{ file: 'LICENSE', text: 'same' }], carries: true }]).length, 6);
  assert.throws(() => packageTexts(root, [p('gone')]), /node_modules\/gone is not installed/);
});

const LOCK = `version = 4

[[package]]
name = "ours"
version = "0.1.0"

[[package]]
name = "zed"
version = "2.0.0"
source = "registry+x"

[[package]]
name = "abc"
version = "1.0.0"
source = "registry+x"
`;

test('the crate record is refreshed from cargo and refused when the lockfile moved', () => {
  assert.deepEqual(lockedCrates(LOCK), [
    { name: 'abc', version: '1.0.0' },
    { name: 'zed', version: '2.0.0' },
  ]);
  const root = tree({ 'core/Cargo.lock': LOCK, 'docs/licenses/keep': '', 'reg/abc/LICENSE-MIT': 'abc terms', 'reg/zed/lib.rs': '' });
  const meta = (name: string, version: string, extra = {}) => ({
    name,
    version,
    authors: ['A', 'B'],
    manifest_path: path.join(root, 'reg', name, 'Cargo.toml'),
    ...extra,
  });
  const exec = recorder(() =>
    JSON.stringify({ packages: [meta('zed', '2.0.0'), meta('ours', '0.1.0'), meta('abc', '1.0.0', { license: 'MIT' })] }),
  );
  refreshCrates(root, exec as any);
  assert.equal(exec.calls[0][0], 'cargo');
  assert.ok(exec.calls[0][1].includes('--locked'));
  const crates = recordedCrates(root);
  assert.deepEqual(
    crates.map((c: any) => [c.name, c.license, c.files.length]),
    [
      ['abc', 'MIT', 1],
      ['zed', null, 0],
    ],
  );
  assert.deepEqual(
    crateEntries(crates).map((c) => [c.carries, c.author]),
    [
      [true, 'A, B'],
      [false, 'A, B'],
    ],
  );
  assert.throws(() => refreshCrates(root, (() => '{"packages":[]}') as any), /lists 0 of the 2 locked crates/);
  fs.writeFileSync(path.join(root, 'core/Cargo.lock'), LOCK.replace('2.0.0', '2.0.1'));
  assert.throws(() => recordedCrates(root), /run npm run third-party -- --crates/);
});

test('the Host notices copy only the license texts kept in the repository, and a copied entry without a text is a row elsewhere', () => {
  const root = tree({ 'docs/licenses/x': 'Copied terms' });
  const text = gen.buildHostNotices({
    root,
    inventory: { npm: [], crates: [] },
    features: [
      {
        notices: [
          { title: 'Adapted', path: 'docs/licenses/x' },
          { title: 'Bundled', path: 'node_modules/q/LICENSE' },
        ],
      },
    ],
  });
  assert.match(text, /#### Adapted\n\n```text\nCopied terms/);
  assert.doesNotMatch(text, /Bundled/);
});

test('--crates refreshes the record before the files are written', () => {
  const order: string[] = [];
  const fsx = { existsSync: () => false, readFileSync: () => '', writeFileSync: () => order.push('write') };
  gen.main(['--crates'], {
    refresh: (() => void order.push('crates')) as any,
    files: () => [['/a', 'a', 'A']],
    fsx: fsx as any,
    log: () => {},
  });
  assert.deepEqual(order, ['crates', 'write']);
});

test('rows are ordered by name then version, and a missing license says so', () => {
  const rows = [
    { name: 'b', version: '1.0.0' },
    { name: 'a', version: '2.0.0' },
    { name: 'a', version: '1.0.0', license: 'A|B' },
  ].sort(byName);
  assert.deepEqual(table('## T', rows).slice(4, 7), [
    '| `a` | 1.0.0 | A\\|B |',
    '| `a` | 2.0.0 | not stated |',
    '| `b` | 1.0.0 | not stated |',
  ]);
});

test('one row per name and version, past those already listed', () => {
  const p = (name: string, version: string) => ({ name, version });
  assert.deepEqual(unique([p('a', '1'), p('a', '1'), p('a', '2'), p('b', '1')], new Set(['b@1'])), [p('a', '1'), p('a', '2')]);
});
