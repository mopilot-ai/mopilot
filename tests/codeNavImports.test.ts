// What imports and re-exports mean to code navigation (src/lib/codeNavImports.ts): module names before the dot, barrels followed, and what stays doubtful
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILES, moduleSources } from '../src/lib/codeNav.ts';
import { ask, folder, places } from './support/code-nav.ts';

test('a lone word before the dot that an import binds to a module jumps to that module’s own declaration', async () => {
  const api = { '/r/src/lib/api.ts': 'export function fetchUser() {}\n', '/r/src/barrel.ts': "export * from './lib/api';\n" };
  for (const bound of [
    "import * as api from '@/lib/api';",
    "import * as api from './barrel';",
    "import api from './lib/api';",
    "import api, { other } from 'pkg';",
    "import api = require('./lib/api');",
    "const api = require('./lib/api');",
    "const api: Api = await import('./lib/api');",
    "function f() {\n  const api = require('./lib/api');",
  ]) {
    const found = await ask('definition', folder(api).deps, `${bound}\napi.fetchUser();\n`, 'fetchUser();');
    assert.equal(found!.jump?.path, '/r/src/lib/api.ts', bound);
  }
  const py = { '/r/utils.py': 'def helper():\n    pass\n' };
  const main = { path: '/r/main.py' };
  for (const [bound, name] of [
    ['import utils', 'utils'],
    ['import os, app.utils as u  # both', 'u'],
    ['from app import utils', 'utils'],
    ['from app import (\n    other,  # one\n    utils as u,\n)', 'u'],
  ]) {
    const found = await ask('definition', folder(py).deps, `${bound}\n${name}.helper()\n`, 'helper', main);
    assert.equal(found!.jump?.path, '/r/utils.py', bound);
  }
});

test('of several module-level namesakes the file the import names wins, else they are listed; a member is never certain', async () => {
  const two = {
    '/r/src/lib/api/index.ts': 'export function get() {}\n',
    '/r/src/other.ts': 'export function get() {}\n',
    '/r/src/cache.ts': 'export class C {\n  get() {}\n}\n',
  };
  const named = await ask('definition', folder(two).deps, "import * as api from '@/lib/api';\napi.get();\n", 'get()');
  assert.deepEqual([named!.jump?.path, named!.hits.length], ['/r/src/lib/api/index.ts', 3]);
  const unnamed = await ask('definition', folder(two).deps, "import * as x from '.';\nx.get();\n", 'get()');
  assert.deepEqual([unnamed!.jump, unnamed!.hits.length], [undefined, 3]);
  const only = { '/r/src/cache.ts': two['/r/src/cache.ts'] };
  const member = await ask('definition', folder(only).deps, "import utils from 'utils';\nutils.get();\n", 'get()');
  assert.deepEqual([member!.jump, places(member)], [undefined, ['/r/src/cache.ts:2']]);
  // the file's own declaration is not another module's
  const own = "import os from 'os';\nfunction cpus() {}\nos.cpus();\n";
  assert.equal((await ask('definition', folder({}).deps, own, 'cpus();'))!.jump, undefined);
});

test('a default import or a require of a plain object reaches its members in the file it names, a namespace does not', async () => {
  const api = { '/r/src/api.ts': 'export default {\n  fetchUser() {},\n};\n' };
  const mock = { '/r/src/mock.ts': 'export function fetchUser() {}\n' };
  const jump = async (files: Record<string, string>, bound: string) =>
    (await ask('definition', folder(files).deps, `${bound}\napi.fetchUser();\n`, 'fetchUser();'))!.jump?.path;
  for (const bound of ["import api from './api';", "import api from '@/api';", "const api = require('./api');"])
    assert.equal(await jump({ ...api, ...mock }, bound), '/r/src/api.ts', bound);
  assert.equal(await jump(api, "import * as api from './api';"), undefined);
  assert.equal(await jump(api, "import api from './other';"), undefined, 'a member of a file nothing names');
  const both = { '/r/src/api.ts': 'export const a = { get() {} };\nexport default { get() {} };\n' };
  const twice = await ask('definition', folder(both).deps, "import api from './api';\napi.get();\n", 'get();');
  assert.deepEqual([twice!.jump, twice!.hits.length], [undefined, 2]);
});

test('a parameter, a local, a chain, a class or a plain value before the dot is no module', async () => {
  const disk = { '/r/src/path.ts': 'export function join() {}\n' };
  const star = "import * as path from './path';\n";
  for (const use of [
    `${star}class A { f() { this.path.join(); } }`,
    `${star}a?.path.join();`,
    `${star}const f = (path) => path.join();`,
    `${star}function f() {\n  const path = make();\n  path.join();\n}`,
    "const path = require('./path').posix;\npath.join();",
    "import { path } from './path';\npath.join();",
    'path.join();',
  ]) {
    const found = await ask('definition', folder(disk).deps, `${use}\n`, 'join();');
    assert.deepEqual([found!.jump, places(found)], [undefined, ['/r/src/path.ts:1']], use);
  }
  assert.equal((await ask('definition', folder(disk).deps, `${star}f(...path.join());\n`, 'join()'))!.jump?.path, '/r/src/path.ts');
  // a capital imported by default or out of a module is a class: its method is what is named
  const user = { '/r/src/user.ts': 'export default class User {\n  static create() {}\n}\n' };
  const made = await ask('definition', folder(user).deps, "import User from './user';\nUser.create();\n", 'create();');
  assert.equal(made!.jump?.path, '/r/src/user.ts');
  assert.deepEqual(moduleSources('/r/a.py', 'from . import User\n', 'User'), []);
  assert.deepEqual(moduleSources('/r/a.py', 'import a.b\n', 'a'), []);
  assert.deepEqual(moduleSources('/r/a.py', 'from .p import x as y, (\n', 'y'), ['/r/p/x']);
});

test('a re-export is followed to the declaration, past a search cut too', async () => {
  const many = (word: string, ext: string, line: string) =>
    Object.fromEntries(Array.from({ length: MAX_FILES + 5 }, (_, i) => [`/r/src/f${i}.${ext}`, line.replace('$', word)]));
  const filler = many('open', 'ts', 'const o = { $: () => 1 };\n');
  const real = { '/r/z/real.ts': 'export function open() {}\n' };
  const main = "import { open } from '../z';\nopen();\n";
  for (const barrel of [
    "export * from './real';",
    "export { a, open } from './real';",
    "export type { open } from './real';\nexport * from './nowhere';",
  ]) {
    const found = await ask('definition', folder({ ...filler, ...real, '/r/z/index.ts': `${barrel}\n` }).deps, main, 'open();');
    assert.equal(found!.jump?.path, '/r/z/real.ts', barrel);
  }
  const renamed = {
    '/r/z/index.ts': "export { type start as open, other } from './real';\n",
    '/r/z/real.ts': 'export function start() {}\n',
  };
  assert.equal((await ask('definition', folder({ ...filler, ...renamed }).deps, main, 'open();'))!.jump?.path, '/r/z/real.ts');
  const pyMain = { path: '/r/src/main.py' };
  for (const [line, name] of [
    ['from .real import open', 'open'],
    ['from .real import *', 'open'],
    ['from .real import start as open, other', 'start'],
  ]) {
    const disk = { '/r/z/__init__.py': `${line}\n`, '/r/z/real.py': `def ${name}():\n    pass\n` };
    const found = await ask('definition', folder(disk).deps, 'from ..z import open\nopen()\n', 'open()', pyMain);
    assert.equal(found!.jump?.path, '/r/z/real.py', line);
  }
  // only an __init__.py passes a name on
  const plain = { ...many('open', 'py', 'class C:\n    $ = 1\n'), '/r/z/mod.py': 'from .real import open\n' };
  const not = await ask('definition', folder(plain).deps, 'from ..z.mod import open\nopen()\n', 'open()', pyMain);
  assert.equal(not!.jump, undefined);
});

test('re-exports stop after five files, at a file already read and when nobody waits', async () => {
  const chain = (length: number) => {
    const disk: Record<string, string> = { '/r/z/f0.ts': "export * from './f0';\nexport * from './f1';\n" };
    // quoted by JSON.stringify: a quote right after `from` reads as an import of this whole folder (scripts/source-references.mjs)
    for (let i = 1; i < length - 1; i++) disk[`/r/z/f${i}.ts`] = `export * from ${JSON.stringify(`./f${i + 1}`)};\n`;
    disk[`/r/z/f${length - 1}.ts`] = 'export function open() {}\n';
    return disk;
  };
  const main = "import { open } from '../z/f0';\nopen();\n";
  for (const [length, reached] of [
    [5, true],
    [6, false],
  ] as const) {
    const reads: string[] = [];
    const { deps } = folder(
      {},
      { read: async (path) => (reads.push(path), chain(length)[path] ?? null), search: async () => ({ matches: [], truncated: false }) },
    );
    const found = await ask('definition', deps, main, 'open();');
    assert.equal(found!.jump?.path === `/r/z/f${length - 1}.ts`, reached, String(length));
    assert.equal(reads.filter((path) => path === '/r/z/f0.ts').length, 1);
  }
});
