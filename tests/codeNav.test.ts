// Code navigation's lookup (src/lib/codeNav.ts) over a folder in memory and the real parsers: the order a definition is found in, ranking, unsaved text, cancel, a folder that is home, and lists that are cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  declarationPattern,
  importSources,
  isMember,
  MAX_FILES,
  MAX_ROWS,
  moduleSources,
  ONE_FILE_NOTE,
  rankOf,
  shownPath,
  targetLine,
  wordAt,
  type LookupKind,
  type NavDeps,
} from '../src/lib/codeNav.ts';
import { ask, folder, parseFile, places } from './support/code-nav.ts';

test('the word at the caret, and whether it is a member', () => {
  assert.deepEqual(wordAt('a = foo;', 7), { word: 'foo', from: 4 });
  assert.deepEqual(wordAt('$name', 2), { word: 'name', from: 1 });
  assert.equal(wordAt('a + ', 4), null);
  assert.equal(wordAt('x = 12', 5), null);
  assert.equal(isMember('a.foo', 2), true);
  assert.equal(isMember('a?.\n  foo', 6), true);
  assert.equal(isMember('p->foo', 3), true);
  assert.equal(isMember('...foo', 3), false);
  assert.equal(isMember('foo', 0), false);
});

test('one declaration elsewhere jumps; several are listed with their lines, tests and built files last', async () => {
  const text = "import { x } from './x';\ngreet();\n";
  const one = folder({ '/r/lib/hello.ts': 'export function greet() {}\n' });
  const r = (await ask('definition', one.deps, text, 'greet'))!;
  assert.equal(r.title, 'Definitions of greet');
  assert.deepEqual(r.jump, { path: '/r/lib/hello.ts', line: 1, column: 16, text: 'export function greet() {}' });
  assert.deepEqual(one.searches[0].opts.extensions.slice(0, 2), ['ts', 'tsx']);
  assert.equal(one.searches[0].opts.lane, 'code-nav');
  assert.equal(one.searches[0].opts.regex, true);

  const many = folder({
    '/r/tests/a.ts': 'function greet() {}',
    '/r/zz/b.ts': '\nfunction greet() {}',
    '/r/src/c.ts': 'function greet() {}',
    '/r/src/notes.ts': '// function greet() {}\ngreet();\n',
  });
  const listed = (await ask('definition', many.deps, text, 'greet'))!;
  assert.equal(listed.jump, undefined);
  assert.deepEqual(places(listed), ['/r/src/c.ts:1', '/r/zz/b.ts:2', '/r/tests/a.ts:1']);
  assert.equal(listed.hits[0].text, 'function greet() {}');
});

test('a relative import that declares the word is the only answer', async () => {
  const disk = { '/r/src/one/index.ts': 'export const greet = () => 1;', '/r/src/two.ts': 'export function greet() {}' };
  const r = await ask('definition', folder(disk).deps, "import { greet } from './one';\ngreet();\n", 'greet', { nth: 1 });
  assert.equal(r!.jump!.path, '/r/src/one/index.ts');
  assert.deepEqual(importSources('/r/src/a.ts', "import d, * as ns from '../up.js';", 'ns'), ['/r/up']);
  assert.deepEqual(importSources('/r/p/a.py', 'from ..pkg.mod import (\n  greet,\n)\nfrom .x import other', 'greet'), ['/r/pkg/mod']);
  assert.deepEqual(importSources('/r/a.go', 'import "x"', 'x'), []);
});

test('a local or parameter of the open file comes first, the innermost one, but not for a member', async () => {
  const text = 'const v = 0;\nfunction f(v) {\n  return (v) => v;\n}\nfunction g() { const v = 2; return v + o.v; }\n';
  const { deps, searches } = folder({ '/r/src/b.ts': 'export function v() {}' });
  assert.deepEqual(places(await ask('definition', deps, text, 'v;')), ['/r/src/a.ts:3']);
  assert.deepEqual(places(await ask('definition', deps, text, 'v + o')), ['/r/src/a.ts:5']);
  assert.equal(searches.length, 0);
  // `o.v` is no local: the declarations are searched, and locals are not among them
  assert.deepEqual(places(await ask('definition', deps, text, 'v; }')), ['/r/src/a.ts:1', '/r/src/b.ts:1']);
});

test('the open file is read as the editor holds it, other unsaved files as their drafts, huge and binary ones not at all', async () => {
  const disk = {
    '/r/src/a.ts': 'function old() {}',
    '/r/src/big.ts': `function fresh() {}\n${'x'.repeat(400_001)}`,
    '/r/src/bin.ts': 'function fresh() {}\0',
    '/r/src/crlf.ts': '\r\nfunction fresh() {}\r\n',
    '/r/src/draft.ts': '',
    '/r/src/gone.ts': 'function fresh() {}',
  };
  const { deps } = folder(disk, {
    drafts: () => ['/r/src/draft.ts', '/elsewhere/d.ts', '/r/src/d.py'],
    read: async (path) => {
      if (path.endsWith('gone.ts')) throw new Error('gone');
      return path.endsWith('draft.ts') ? 'function fresh() {}' : ((disk as Record<string, string>)[path] ?? null);
    },
  });
  const r = await ask('definition', deps, 'fresh();\nfunction typed() {}\nfresh', 'fresh');
  assert.deepEqual(places(r), ['/r/src/crlf.ts:2', '/r/src/draft.ts:1']);
  const typed = await ask('definition', deps, 'typed();\nfunction typed() {}\n', 'typed');
  assert.deepEqual(typed!.jump!.line, 2);
});

test('asked on the declaration itself, its references are shown', async () => {
  const { deps } = folder({ '/r/src/b.ts': "greet();\n// greet\nconst s = 'greet';\ngreet(); greet();\n" });
  const r = (await ask('definition', deps, 'export function greet() {}\ngreet;\n', 'greet'))!;
  assert.equal(r.title, 'References to greet');
  assert.deepEqual(places(r), ['/r/src/a.ts:2', '/r/src/b.ts:1', '/r/src/b.ts:4']);
});

test('references: whole words in code, the caret’s own spot left out, one jumps, none says so', async () => {
  const { deps } = folder({ '/r/src/b.ts': 'regreet(); greeting(); // greet\n' });
  const none = (await ask('references', deps, 'greet();', 'greet'))!;
  assert.deepEqual([none.hits.length, none.empty], [0, 'No other references found']);
  // another use on the caret's line counts
  const one = (await ask('references', deps, 'greet(greet);', 'greet'))!;
  assert.deepEqual([one.jump!.line, one.jump!.column], [1, 6]);
});

test('nothing declares it: text matches, which never jump; nothing at all says so', async () => {
  const { deps } = folder({ '/r/src/b.ts': 'call(thing.magic);\n' });
  const r = (await ask('definition', deps, 'magic;\n', 'magic'))!;
  assert.equal(r.title, 'Text matches for magic');
  assert.equal(r.jump, undefined);
  assert.deepEqual(places(r), ['/r/src/b.ts:1']);
  const none = (await ask('definition', folder({}).deps, 'nothing;', 'nothing'))!;
  assert.deepEqual([none.title, none.empty], ['Definitions of nothing', 'No definition found']);
  assert.equal((await ask('definition', deps, '( );', '('))!.empty, 'No definition found');
  assert.equal((await ask('references', deps, '( );', '('))!.empty, 'No other references found');
});

test('a file of no known language is searched by its own extension, and one with no extension alone', async () => {
  const { deps, searches } = folder({ '/r/b.txt': 'magic' });
  const r = await ask('definition', deps, 'magic', 'magic', { path: '/r/a.txt' });
  assert.equal(r!.title, 'Text matches for magic');
  assert.deepEqual(searches[0].opts.extensions, ['txt']);
  await ask('references', deps, 'magic', 'magic', { path: '/r/Makefile' });
  assert.deepEqual(searches[1].opts.extensions, []);
});

test('the server’s answer is taken as it is: one jumps, on the declaration it shows references', async () => {
  const kinds: LookupKind[] = [];
  const disk = { '/r/lib/x.ts': 'one\n  greet here\n' };
  const server: NavDeps['server'] = async (kind) => {
    kinds.push(kind);
    return [{ path: '/r/lib/x.ts', line: 2, column: 2 }];
  };
  const { deps, searches } = folder(disk, { server });
  const r = (await ask('definition', deps, 'greet();', 'greet'))!;
  assert.deepEqual(r.jump, { path: '/r/lib/x.ts', line: 2, column: 2, text: 'greet here' });
  assert.equal((await ask('references', deps, 'greet();', 'greet'))!.jump!.line, 2);
  assert.equal(searches.length, 0);
  // the server's only reference is the caret itself
  const self = folder(disk, { server: async () => [{ path: '/r/src/a.ts', line: 1, column: 0 }] });
  assert.equal((await ask('definition', self.deps, 'greet();', 'greet'))!.empty, 'No other references found');
  // a place in a file that cannot be read still lists, with no text
  const lost = folder(
    {},
    {
      server: async () => [
        { path: '/gone', line: 1, column: 0 },
        { path: '/r/src/a.ts', line: 1, column: 0 },
      ],
    },
  );
  assert.deepEqual(
    (await ask('definition', lost.deps, 'greet();', 'greet'))!.hits.map((h) => h.text),
    ['', 'greet();'],
  );
  // no answer: the search takes over
  const silent = folder({ '/r/b.ts': 'function greet() {}' }, { server: async () => null });
  assert.equal((await ask('definition', silent.deps, 'greet();', 'greet'))!.jump!.path, '/r/b.ts');
});

test('nobody waiting any more: no answer, wherever the lookup was', async () => {
  const disk = { '/r/src/b.ts': 'function greet() {}', '/r/src/c.ts': 'magic' };
  /** Alive for the first `n` checks. */
  const after = (n: number, extra: Partial<NavDeps> = {}) => folder(disk, { alive: () => n-- > 0, ...extra }).deps;
  const server = async () => [{ path: '/r/src/b.ts', line: 1, column: 9 }];
  assert.equal(await ask('definition', after(0, { server }), 'greet();', 'greet'), null);
  assert.equal(await ask('definition', after(0), 'greet();', 'greet'), null);
  assert.equal(await ask('definition', after(1), 'greet();', 'greet'), null);
  assert.equal(await ask('references', after(0), 'greet();', 'greet'), null);
  assert.equal(await ask('references', after(2), 'greet();', 'greet'), null);
  assert.equal(await ask('definition', after(2), 'magic;', 'magic'), null);
});

test('a home or root folder is not searched: this file alone, and it says so', async () => {
  const { deps, searches } = folder({ '/r/b.ts': 'function greet() {}' });
  const r = (await ask('definition', deps, 'greet();', 'greet', { root: null }))!;
  assert.deepEqual([r.empty, r.note], ['No definition found', ONE_FILE_NOTE]);
  const refs = (await ask('references', deps, 'greet(); greet\ngreet', 'greet', { root: null }))!;
  assert.deepEqual([refs.hits.length, refs.note], [2, ONE_FILE_NOTE]);
  assert.equal(searches.length, 0);
});

test('cut lists say there is more: too many rows, too many files, a search that was cut', async () => {
  const rows = folder({ '/r/b.ts': 'greet\n'.repeat(MAX_ROWS + 5) });
  const r = (await ask('references', rows.deps, 'x(greet)', 'greet'))!;
  assert.deepEqual([r.hits.length, r.more, r.jump], [MAX_ROWS, true, undefined]);
  const files = folder(Object.fromEntries(Array.from({ length: MAX_FILES + 2 }, (_, i) => [`/r/f${i}.ts`, 'function greet() {}'])));
  const d = (await ask('definition', files.deps, 'greet()', 'greet'))!;
  assert.deepEqual([d.hits.length, d.more], [MAX_FILES - 1, true]);
  const cut = folder(
    {},
    { search: async () => ({ matches: [{ path: 'b.ts' }], truncated: true }), read: async () => 'function greet() {}' },
  );
  const one = (await ask('definition', cut.deps, 'greet()', 'greet'))!;
  assert.deepEqual([one.hits.length, one.more, one.jump], [1, true, undefined]);
});

test('ranking, names in a list, the line a jump lands on and the pattern of a word with a dollar', () => {
  assert.equal(rankOf('/r/a.ts', '/r/a.ts', '/r'), 0);
  assert.equal(rankOf('/r/b.ts', '/r/a.ts', '/r'), 1);
  assert.equal(rankOf('/r/x/b.ts', '/r/a.ts', '/r'), 2);
  for (const path of ['/r/dist/b.js', '/r/b.test.ts', '/r/b_test.go', '/r/x/vendor/b.go', '/other/__generated__/c.ts'])
    assert.equal(rankOf(path, '/r/a.ts', '/r'), 3, path);
  assert.equal(shownPath('/r/x/b.ts', '/r'), 'x/b.ts');
  assert.equal(shownPath('C:\\r\\b.ts', 'C:\\r'), 'b.ts');
  assert.equal(shownPath('/other/b.ts', '/r'), 'b.ts');
  const lines = ['a', 'b', 'word', 'd'];
  assert.equal(targetLine(lines, 1, 'word'), 3);
  assert.equal(targetLine(lines, 4, 'word'), 3);
  assert.equal(targetLine(lines, 99, 'none'), 4);
  assert.equal(targetLine(lines, 0), 1);
  assert.match('const $el = 1', new RegExp(declarationPattern('js', '$el').replace('\\b\\$el', '\\$el')));
});

test('two declarations of a local: the one nearest the caret; a candidate that cannot be read is passed over', async () => {
  const text = 'function f() {\n  var v = 1;\n  v;\n  var v = 2;\n}\n';
  assert.deepEqual(places(await ask('definition', folder({}).deps, text, 'v;')), ['/r/src/a.ts:2']);
  const { deps } = folder({ '/r/src/b.ts': 'greet();' }, { drafts: () => ['/r/src/lost.ts'] });
  assert.deepEqual(places(await ask('references', deps, 'x(greet)', 'greet')), ['/r/src/b.ts:1']);
});

test('a method of a returned or stored object is found by its member, never swapped for a namesake', async () => {
  const editor = 'export function createEditor() {\n  return { goToPlace() {} };\n}\n';
  const router = 'export class Router {\n  goToPlace() {}\n}\n';
  const listed = (await ask(
    'definition',
    folder({ '/r/editor.ts': editor, '/r/router.ts': router }).deps,
    'e.goToPlace();\n',
    'goToPlace',
  ))!;
  assert.equal(listed.jump, undefined);
  assert.deepEqual(places(listed), ['/r/editor.ts:2', '/r/router.ts:2']);

  // the bare call is the imported function, not the property that wraps it
  const store = "import { openTab } from './tabs';\nexport const s = create(() => ({\n  openTab: (p) => openTab(p),\n}));\n";
  const tabs = folder({ '/r/src/tabs.ts': 'export function openTab(p) {}\n' });
  assert.equal((await ask('definition', tabs.deps, store, 'openTab(p)', { nth: 0 }))!.jump?.path, '/r/src/tabs.ts');
  const close = "import { close } from './db';\nexport const pool = { close() {\n  close();\n} };\n";
  const db = folder({ '/r/src/db.ts': 'export const close = () => {};\n' });
  assert.equal((await ask('definition', db.deps, close, 'close();'))!.jump?.path, '/r/src/db.ts');

  // with no import a bare call cannot mean the method: it is listed, not jumped to
  const bare = (await ask('definition', folder({ '/r/b.ts': router }).deps, 'goToPlace();\n', 'goToPlace'))!;
  assert.deepEqual([bare.jump, places(bare)], [undefined, ['/r/b.ts:2']]);
  // a Vue template does name methods bare
  const vue = '<template><b @click="goToPlace" /></template>\n';
  const inVue = await ask('definition', folder({ '/r/b.ts': router }).deps, vue, 'goToPlace', { path: '/r/src/a.vue' });
  assert.equal(inVue!.jump?.path, '/r/b.ts');
  // Python's methods and class values are members too, decorated ones included
  const py = 'class Cache:\n    size = 1\n\n    @property\n    def get(self):\n        pass\n';
  for (const word of ['get', 'size']) {
    const found = await ask('definition', folder({ '/r/c.py': py }).deps, `${word}()\n`, word, { path: '/r/a.py' });
    assert.deepEqual([found!.jump, found!.hits.length], [undefined, 1], word);
  }
});

test('the import rule reads a bare name, or a whole module before the dot, and no other member', async () => {
  const disk = {
    '/r/src/core.ts': 'export const get = () => 1;\nexport const join = () => 2;\n',
    '/r/src/cache.ts': 'export class Cache {\n  get() {}\n}\n',
  };
  const use = "import { get, join } from './core';\nimport { Cache } from './cache';\nconst c = new Cache();\nc.get('a');\nparts.join();\n";
  const get = (await ask('definition', folder(disk).deps, use, "get('a')"))!;
  assert.deepEqual([get.jump, places(get)], [undefined, ['/r/src/cache.ts:2', '/r/src/core.ts:1']]);
  const join = (await ask('definition', folder(disk).deps, use, 'join()'))!;
  assert.deepEqual([join.jump, places(join)], [undefined, ['/r/src/core.ts:2']]);

  const star = "import * as core from './core';\ncore.get();\nother().get();\n";
  assert.equal((await ask('definition', folder(disk).deps, star, 'get()'))!.jump?.path, '/r/src/core.ts');
  assert.equal((await ask('definition', folder(disk).deps, star, 'get()', { nth: 1 }))!.jump, undefined);
  const py = { '/r/src/util.py': 'def helper():\n    pass\n', '/r/x/y.py': 'def helper():\n    pass\n' };
  const at = { path: '/r/src/a.py' };
  assert.equal(
    (await ask('definition', folder(py).deps, 'from . import util\nutil.helper()\n', 'helper', at))!.jump?.path,
    '/r/src/util.py',
  );
  assert.deepEqual(moduleSources('/r/a.go', '', 'x'), []);
  assert.deepEqual(moduleSources('/r/a.ts', "import d, * as ns from './m.js';", 'ns'), ['/r/m']);
});

test('the imported file is read however many files the search finds or cuts', async () => {
  const disk: Record<string, string> = {
    '/r/z/real.ts': 'export function open() {}\n',
    '/r/z/B.vue': '<script setup>\nfunction save() {}\n</script>\n',
  };
  for (let i = 0; i < MAX_FILES + 5; i++) disk[`/r/src/f${i}.ts`] = 'const o = { open: n };\n';
  const main = "import { open } from '../z/real';\nopen();\n";
  assert.equal((await ask('definition', folder(disk).deps, main, 'open();'))!.jump?.path, '/r/z/real.ts');
  const vue = "import { save } from '../z/B.vue';\nsave();\n";
  assert.equal((await ask('definition', folder(disk).deps, vue, 'save();'))!.jump?.path, '/r/z/B.vue');
  let alive = true;
  const stopped = folder(disk, { alive: () => alive, read: async () => ((alive = false), null) });
  assert.equal(await ask('definition', stopped.deps, main, 'open();'), null);
});

test('an unsaved file beside the folder, sharing its prefix, is no part of it', async () => {
  const drafts = () => ['/r-old/h.ts'];
  const { deps } = folder({ '/r-old/h.ts': 'export function helper() {}\n' }, { drafts });
  assert.equal((await ask('definition', deps, 'helper();\n', 'helper'))!.empty, 'No definition found');
});

test('references count what a string interpolates and what a Vue template runs', async () => {
  const cases: [string, string, string, number[]][] = [
    ['s.sh', 'DIR=/tmp/x\necho "$DIR"\nrm -rf "${DIR}/cache" \'$DIR\'\nx="$(ls $DIR)"$DIR$B\n', 'DIR', [2, 3, 4]],
    [
      'A.vue',
      '<template>\n<b @click="save" />\n<b :title="save()" class="save" />\n</template>\n<script setup>\nfunction save() {}\n</script>\n',
      'save() {}',
      [2, 3],
    ],
    ['a.kt', 'fun greet(n: String) = n\nfun main() { println("${greet("greet")}") }\n', 'greet', [2]],
    ['a.php', '<?php\n$name = 1;\necho "hi $name";\necho "name";\n', 'name', [3]],
  ];
  for (const [file, text, needle, lines] of cases) {
    const path = `/r/${file}`;
    const found = (await ask('references', folder({ [path]: text }).deps, text, needle, { path }))!;
    assert.deepEqual(
      found.hits.map((h) => h.line),
      lines,
      file,
    );
  }
});

test('a Dart const call is no declaration', async () => {
  const text =
    'Widget build() {\n  return Column(children: [\n    const SizedBox(\n    const SizedBox(height: 2),\n    const Tab(),\n  ]);\n}\n';
  const parsed = await parseFile('a.dart', text);
  assert.deepEqual(
    parsed!.decls.map((d) => d.name),
    ['build'],
  );
});

test('a file no parser reads and a Python import of other names bring no declaration', async () => {
  const { deps } = folder({ '/r/src/b.ts': 'export function greet() {}\n' }, { parse: async () => null });
  const found = await ask('definition', deps, 'greet();\n', 'greet');
  assert.equal(found!.title, 'Text matches for greet');
  assert.deepEqual(moduleSources('/r/a.py', 'from . import other\n', 'util'), []);
});
