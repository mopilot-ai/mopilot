// scripts/typed-changes.mjs: an implicit `any` or a JSDoc `any` fails only on a line the change added, outside tests;
// what tsc prints is read as it prints it, and a tsc that gave no answer is never a pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { held, jsdocAnyLines, main, parseErrors, strictOutput, untyped } from '../scripts/typed-changes.mjs';

const TSC = [
  "electron/session/a.cjs(3,14): error TS7006: Parameter 'chat' implicitly has an 'any' type.",
  "electron/session/a.cjs(9,3): error TS7008: Member 'queue' implicitly has an 'any' type.",
  "tests/support/kit.ts(2,8): error TS7006: Parameter 'x' implicitly has an 'any' type.",
  "host/src/b.mjs(1,20): error TS7031: Binding element 'log' implicitly has an 'any' type.",
  '',
  'Found 4 errors in 3 files.',
].join('\n');

/** A tsc that exits with `status` having printed `stdout`, and the calls made to it. */
function fakeTsc(status: number | null, stdout: string | null, more: Record<string, unknown> = { stderr: '' }) {
  const calls: unknown[][] = [];
  const run = ((...call: unknown[]) => {
    calls.push(call);
    return { status, stdout, ...more };
  }) as unknown as typeof spawnSync;
  return { run, calls };
}

test('parseErrors reads each error tsc prints, and nothing from its summary', () => {
  assert.deepEqual(parseErrors(TSC), [
    { file: 'electron/session/a.cjs', line: 3, message: "TS7006: Parameter 'chat' implicitly has an 'any' type." },
    { file: 'electron/session/a.cjs', line: 9, message: "TS7008: Member 'queue' implicitly has an 'any' type." },
    { file: 'tests/support/kit.ts', line: 2, message: "TS7006: Parameter 'x' implicitly has an 'any' type." },
    { file: 'host/src/b.mjs', line: 1, message: "TS7031: Binding element 'log' implicitly has an 'any' type." },
  ]);
  assert.deepEqual(parseErrors('Found 0 errors.\n'), []);
});

test('held: code outside the tests', () => {
  assert.deepEqual(
    ['electron/a.cjs', 'src/x.tsx', 'shared/m.d.mts', 'tests/a.test.ts', 'tests/support/kit.ts', 'docs/a.md', 'electron/boundary.json'].map(
      held,
    ),
    [true, true, true, false, false, false, false],
  );
});

test('jsdocAnyLines names the lines where a JSDoc type says any, and not the words, strings or keys around it', () => {
  const text = [
    '// any comment that is not JSDoc: {any}', // 1
    '/** @param {any} chat any chat at all */', // 2: the type, not the prose
    'function a(chat) {}', // 3
    '/**', // 4
    ' * @param {{', // 5
    ' *   send: (text: string) => Promise<any>,', // 6: inside a type that runs over lines
    ' *   log: (line: string) => void,', // 7
    ' * }} deps', // 8
    " * @param {'any' | 'shown'} target a string literal", // 9
    ' * @param {{ any: boolean, many: number, company?: string }} o keys and longer words', // 10
    ' * @returns {Record<string, any> | any[]} twice on one line, named once', // 11
    ' */', // 12
    'function b(deps, target, o) {}', // 13
    'const c = /** @type {any} */ (b);', // 14: a cast
    '/* @param {any} not JSDoc */', // 15
    '/** {any} with no tag is prose */', // 16
    '/** @type {Map<string, { any?: 1, value: any } */', // 17: a brace left open still ends with its comment
    'const d = "/** not closed";', // 18
  ].join('\n');
  assert.deepEqual(jsdocAnyLines(text), [2, 6, 11, 14, 17]);
  assert.deepEqual(jsdocAnyLines('const none = 1;\n'), []);
});

test('untyped keeps what sits on an added line outside tests, sorted by file and line', () => {
  const added = new Map([
    ['host/src/b.mjs', new Set([1, 2, 3])],
    ['electron/session/a.cjs', new Set([3, 4])],
    // an added test line is not held, and neither is its JSDoc
    ['tests/support/kit.ts', new Set([2])],
    ['tests/fixtures/f.mjs', new Set([1])],
    // TypeScript's own `any` is Biome's to refuse (noExplicitAny), so its comments are not read here
    ['src/lib/x.ts', new Set([1])],
    ['bench/z.mjs', new Set([1])],
  ]);
  const files: Record<string, string> = {
    'host/src/b.mjs': 'export function b({ log }) {}\n/** @type {any} */\nlet x;\n/** @type {any} */\nlet y;\n',
    'electron/session/a.cjs': '/** @param {string} id */\nfunction a(id) {}\n',
    'bench/z.mjs': '/** @type {any} */\nlet z;\n',
  };
  const read = (file: string) => {
    assert.ok(file in files, `only the JavaScript tsconfig.node.json checks is read, not ${file}`);
    return files[file];
  };
  assert.deepEqual(untyped({ added, errors: parseErrors(TSC), read }), [
    {
      file: 'bench/z.mjs',
      line: 1,
      message: 'a JSDoc type says `any`: name the type, or `unknown` for a value that is checked before it is used',
    },
    // line 9's error is on a line the change did not add
    { file: 'electron/session/a.cjs', line: 3, message: "TS7006: Parameter 'chat' implicitly has an 'any' type." },
    { file: 'host/src/b.mjs', line: 1, message: "TS7031: Binding element 'log' implicitly has an 'any' type." },
    // line 4's `any` was there before
    {
      file: 'host/src/b.mjs',
      line: 2,
      message: 'a JSDoc type says `any`: name the type, or `unknown` for a value that is checked before it is used',
    },
  ]);
});

const DIFF = [
  'diff --git a/electron/session/a.cjs b/electron/session/a.cjs',
  '--- a/electron/session/a.cjs',
  '+++ b/electron/session/a.cjs',
  '@@ -2,0 +3 @@',
  '+function a(chat) {}',
  'diff --git a/docs/a.md b/docs/a.md',
  '--- a/docs/a.md',
  '+++ b/docs/a.md',
  '@@ -1 +1 @@',
  '+words',
].join('\n');

/** A git that answers the three questions main asks, and records the base it was asked about. */
function fakeGit({ diff = DIFF, untracked = '' } = {}) {
  const asked: string[][] = [];
  const git = (args: string[]) => {
    asked.push(args);
    if (args[0] === 'merge-base') return 'abc123\n';
    if (args[0] === 'diff') return diff;
    return untracked;
  };
  return { git, asked };
}

test('main fails a change that adds an untyped line, naming each place and the base', () => {
  const { git, asked } = fakeGit();
  const lines: string[] = [];
  const tsc = fakeTsc(2, TSC);
  const code = main(['--base=upstream/main'], {
    git,
    run: tsc.run,
    read: () => 'function a(chat) {}\n',
    log: (l) => lines.push(l),
    repoRoot: '/repo',
  });
  assert.equal(code, 1);
  assert.equal((tsc.calls[0][2] as { cwd: string }).cwd, '/repo');
  assert.deepEqual(asked[0], ['merge-base', 'upstream/main', 'HEAD']);
  assert.deepEqual(asked[1].slice(-1), ['abc123'], 'the diff is against the merge base, not the base’s tip');
  assert.deepEqual(lines, [
    '1 untyped place on lines added since upstream/main:',
    "  electron/session/a.cjs:3  TS7006: Parameter 'chat' implicitly has an 'any' type.",
    'Give each a type (JSDoc in JavaScript). docs/code-quality.md#typed-changes.',
  ]);
});

test('main counts a file git does not track yet as all new, except a test’s fixtures and files that are not code', (t) => {
  const untracked = ['host/src/b.mjs', 'src/.lint-fixture-1/x.ts', 'notes.txt', 'tests/new.test.ts', ''].join('\n');
  const { git, asked } = fakeGit({ untracked });
  const lines: string[] = [];
  // read from the checkout it is given: only the two JavaScript files are there to read
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), 'typed-changes-test-'));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  for (const file of ['host/src/b.mjs', 'electron/session/a.cjs']) {
    mkdirSync(path.join(repoRoot, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(repoRoot, file), 'export function b({ log }) {}\n/** @type {any} */\nlet x;');
  }
  assert.equal(main([], { git, run: fakeTsc(2, TSC).run, log: (l) => lines.push(l), repoRoot }), 1);
  assert.deepEqual(asked[0], ['merge-base', 'origin/main', 'HEAD'], 'with no --base, origin/main');
  assert.deepEqual(lines, [
    '3 untyped places on lines added since origin/main:',
    "  electron/session/a.cjs:3  TS7006: Parameter 'chat' implicitly has an 'any' type.",
    "  host/src/b.mjs:1  TS7031: Binding element 'log' implicitly has an 'any' type.",
    '  host/src/b.mjs:2  a JSDoc type says `any`: name the type, or `unknown` for a value that is checked before it is used',
    'Give each a type (JSDoc in JavaScript). docs/code-quality.md#typed-changes.',
  ]);
});

test('main passes typed lines, and does not run tsc for a change with no code outside tests', () => {
  const typed: string[] = [];
  const clean = "electron/session/a.cjs(9,3): error TS7008: Member 'queue' implicitly has an 'any' type.\n";
  assert.equal(main([], { git: fakeGit().git, run: fakeTsc(2, clean).run, read: () => 'typed', log: (l) => typed.push(l) }), 0);
  assert.deepEqual(typed, ['Typed changes: the lines added since origin/main in 1 file are typed.']);
  const two = `${DIFF}\n--- a/shared/k.mjs\n+++ b/shared/k.mjs\n@@ -1 +1 @@\n+export const k = 1;\n`;
  const both: string[] = [];
  assert.equal(main([], { git: fakeGit({ diff: two }).git, run: fakeTsc(0, '').run, read: () => 'typed', log: (l) => both.push(l) }), 0);
  assert.deepEqual(both, ['Typed changes: the lines added since origin/main in 2 files are typed.']);

  const docs = [
    '--- a/docs/a.md',
    '+++ b/docs/a.md',
    '@@ -1 +1 @@',
    '+words',
    '--- a/tests/a.test.ts',
    '+++ b/tests/a.test.ts',
    '@@ -1 +1 @@',
    '+x',
  ];
  const none: string[] = [];
  const run = (() => assert.fail('nothing to check')) as unknown as typeof spawnSync;
  assert.equal(main([], { git: fakeGit({ diff: docs.join('\n') }).git, run, log: (l) => none.push(l) }), 0);
  assert.deepEqual(none, ['Typed changes: no code outside tests changed since origin/main.']);
});

test('strictOutput turns noImplicitAny on for the Node program and hands back what tsc printed, errors and all', () => {
  const tsc = fakeTsc(2, TSC);
  assert.equal(strictOutput('/repo', tsc.run), TSC);
  assert.deepEqual(tsc.calls[0].slice(0, 2), [
    'npx',
    ['tsc', '--noEmit', '-p', 'tsconfig.node.json', '--noImplicitAny', '--pretty', 'false'],
  ]);
  assert.equal(strictOutput('/repo', fakeTsc(0, '').run), '', 'a program with nothing left to type');
  // no answer is never a pass: tsc could not start, failed without an error we can read, or was killed
  const failed = (status: number | null, stdout: string | null, more: Record<string, unknown>) => () =>
    strictOutput('/repo', fakeTsc(status, stdout, more).run);
  assert.throws(failed(null, null, { error: new Error('spawn npx ENOENT') }), /tsc did not check the Node program \(spawn npx ENOENT\)\./);
  assert.throws(
    failed(1, '', { stderr: 'error TS5083: Cannot read file tsconfig.node.json\n' }),
    /tsc did not check the Node program: error TS5083: Cannot read file tsconfig\.node\.json\./,
  );
  assert.throws(failed(null, '', {}), /tsc did not check the Node program: exit null\./);
});

test('the command reads this checkout, and a base git cannot find is an error, not a pass', () => {
  const bad = spawnSync(process.execPath, ['scripts/typed-changes.mjs', '--base=no-such-ref'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no-such-ref/);
});
