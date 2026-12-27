// The commit hook's lint of the staged files (scripts/precommit.mjs errorsOnly): it finds every error biome.json asks for,
// without the warning rules, two of which make Biome read the whole tree for one file.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stagedErrors } from '../scripts/biome-fixtures.mjs';
import { errorsOnly, precommit, stagedLintArgs } from '../scripts/precommit.mjs';

// any rule's level decides whether the hook may leave it out
export const GUARDS = ['lint/rules/'];

const root = path.join(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const dirs: string[] = [];
after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A small repository with this one's Biome settings, and a folder for its modules. */
function repo() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'staged-lint-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'biome.json'), read('biome.json'));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  fs.cpSync(path.join(root, 'lint/rules'), path.join(dir, 'lint/rules'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

test('only the errors stay: warnings are off, GritQL rules are gone, an override keeps what it turned off', () => {
  const out = errorsOnly({
    $schema: 'x',
    plugins: ['./a.grit'],
    vcs: { enabled: true, useIgnoreFile: true },
    linter: {
      enabled: true,
      rules: {
        preset: 'none',
        suspicious: { a: 'error', b: 'warn', c: { level: 'warn', options: {} }, d: { level: 'error', options: { x: 1 } } },
      },
    },
    overrides: [
      { includes: ['tests/**'], linter: { rules: { suspicious: { a: 'off' } } } },
      { includes: ['src/**'], plugins: ['./b.grit'] },
      { includes: ['web/**'], linter: { enabled: false } },
    ],
  });
  assert.deepEqual(out, {
    vcs: { enabled: true, useIgnoreFile: true, root: '.' },
    linter: {
      enabled: true,
      rules: { preset: 'none', suspicious: { a: 'error', b: 'off', c: 'off', d: { level: 'error', options: { x: 1 } } } },
    },
    overrides: [
      { includes: ['tests/**'], linter: { rules: { suspicious: { a: 'off' } } } },
      { includes: ['src/**'] },
      { includes: ['web/**'], linter: { enabled: false, rules: {} } },
    ],
  });
  assert.deepEqual(errorsOnly({ linter: {} }).overrides, []);
});

test('no GritQL rule reports an error, so leaving them out hides none', () => {
  assert.match(read('lint/rules/swallowed-error.grit'), /register_diagnostic\(/, 'the scan reads what a rule reports');
  for (const file of fs.readdirSync(path.join(root, 'lint/rules')).filter((f) => f.endsWith('.grit'))) {
    const levels = [...read(`lint/rules/${file}`).matchAll(/severity\s*=\s*"(\w+)"/g)].map((m) => m[1]);
    assert.ok(levels.length && levels.every((level) => level === 'warn'), `${file}: ${levels}`);
  }
});

test('Biome reports the same errors with the hook’s settings as with biome.json, and leaves the same files alone', () => {
  const dir = repo();
  const files: Record<string, string> = {
    'src/bad.ts': '// a\nconst unused = 1;\nexport   const x = {a:1}\nexport const y = (v: any) => v;\n',
    'src/protocol/generated.ts': 'const unused = 1\n',
    'tests/any.test.ts': 'export const y = (v: any) => v;\n',
    // no type check reads the specs: a name one never imported would fail only on CI's runner
    'tests/e2e/x.spec.ts': 'export const y = () => openedExternal();\n',
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  spawnSync('git', ['add', '.'], { cwd: dir });
  const args = stagedLintArgs(dir);
  assert.deepEqual(args, ['--config-path=node_modules/.cache/mopilot/staged-lint']);
  const all = stagedErrors(dir);
  assert.deepEqual(stagedErrors(dir, args), all);
  for (const rule of ['noUnusedVariables', 'noExplicitAny', 'format', 'noUndeclaredVariables'])
    assert.ok(
      all.some((line: string) => line.includes(rule)),
      `${rule}: ${all}`,
    );
  assert.ok(!all.some((line: string) => /protocol|any\.test/.test(line)), String(all));
});

test('biome.json itself is read where the copy cannot be kept in the tree', () => {
  const borrowed = repo();
  fs.rmdirSync(path.join(borrowed, 'node_modules'));
  assert.deepEqual(stagedLintArgs(borrowed), [], 'no modules');
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(borrowed, 'node_modules'));
  assert.deepEqual(stagedLintArgs(borrowed), [], 'another checkout’s modules');
  const broken = repo();
  fs.writeFileSync(path.join(broken, 'biome.json'), '{');
  assert.deepEqual(stagedLintArgs(broken), [], 'settings being edited');
});

test('the hook lints with the copy, and with biome.json when the commit changes it', () => {
  const linted = (staged: string) => {
    const calls: string[][] = [];
    const run = (cmd: string, args: string[]) => {
      if (args[0] === 'biome') calls.push(args);
      return { status: 0, stdout: cmd === 'git' && args.includes('--name-status') ? staged : '' };
    };
    const start = () => ({ workers: '1', env: {}, release() {} });
    assert.equal(precommit({ run, start, log: () => {}, lintArgs: () => ['--config-path=copy'] }), 0);
    return calls.map((args) => args.at(-1));
  };
  assert.deepEqual(linted('M\0src/a.ts\0'), ['--config-path=copy']);
  assert.deepEqual(linted('M\0src/a.ts\0M\0biome.json\0'), ['--diagnostic-level=error']);
  assert.deepEqual(linted('M\0web/a.tsx\0'), []);
});
