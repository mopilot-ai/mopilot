// scripts/mac-only-tests.mjs: which unit tests need a real Mac, so the CI checks run the rest on Linux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recorder, runScript } from './support/scripts-shared-cli.ts';

const { MAC_ONLY, macOnly, main } = await import('../scripts/mac-only-tests.mjs');

// built from parts, so this file does not itself read as a test that needs a Mac
const platformIs = (op: string, quote = "'") => `process.platform ${op} ${quote}darwin${quote}`;
const FILES: Record<string, string> = {
  'tests/skips.test.ts': `test('keychain', { skip: ${platformIs('!==')} }, () => {});`,
  'tests/branches.test.ts': `if (${platformIs('===', '"')}) check();`,
  'tests/swift.test.ts': `const builtBin = ${'ensureSageMcp'}({ log: console.error });`,
  'tests/stubbed.test.ts': "Object.defineProperty(process, 'platform', { value: 'darwin' }); native.platform = 'darwin';",
  'tests/builder.test.ts': 'assert.equal(sageMcp.ensureSageMcp({ ...p }), p.exe);',
  'tests/windows.test.ts': "test('modes', { skip: process.platform === 'win32' }, () => {});",
};
const read = (file: string) => FILES[file];

test('a test needs a Mac when it compares the real platform to darwin or builds sage-mcp; a stubbed platform does not', () => {
  assert.deepEqual(macOnly(Object.keys(FILES), read), ['tests/skips.test.ts', 'tests/branches.test.ts', 'tests/swift.test.ts']);
  assert.equal(MAC_ONLY.test(platformIs('==').replaceAll(' ', '')), true);
  assert.equal(MAC_ONLY.test(`${"'darwin'"} !== process.platform`), true);
});

test('the repository: the tests that need a Mac are the ones Linux skips, and no other', () => {
  const found = macOnly([
    'tests/codexProvider.test.ts',
    'tests/admission.test.ts',
    'tests/nativeBuilders.test.ts',
    'tests/macOnlyTests.test.ts',
  ]);
  assert.deepEqual(found, ['tests/codexProvider.test.ts', 'tests/admission.test.ts']);
});

const run = (args: string[], o: { env?: Record<string, string>; files?: string[]; nothing?: boolean } = {}) => {
  const log = recorder();
  const append = recorder();
  const parse = recorder((): { files: string[]; nothingToRun?: boolean } =>
    o.nothing ? { nothingToRun: true, files: [] } : { files: o.files ?? [] },
  );
  const status = main(args, { env: o.env ?? {}, log, append, parse, all: () => Object.keys(FILES), read });
  return { status, log: log.calls.map((c) => c[0]), append: append.calls, parse: parse.calls };
};

test('--all prints every test that needs a Mac, one per line', () => {
  const r = run(['--all']);
  assert.equal(r.status, 0);
  assert.deepEqual(r.log, ['tests/skips.test.ts', 'tests/branches.test.ts', 'tests/swift.test.ts']);
  assert.deepEqual(r.parse, []);
});

test('--changed sends the PR check to macOS only when a related test needs a Mac', () => {
  const out = { GITHUB_OUTPUT: '/out' };
  const mac = run(['--changed=abc'], { env: out, files: ['tests/stubbed.test.ts', 'tests/swift.test.ts'] });
  assert.equal(mac.status, 0);
  assert.deepEqual(mac.parse, [[['--changed=abc', '--related']]]);
  assert.deepEqual(mac.log, ['The related tests need macOS: tests/swift.test.ts']);
  assert.deepEqual(mac.append, [['/out', 'mac=true\n']]);
  const linux = run(['--changed=abc'], { env: out, files: ['tests/stubbed.test.ts'] });
  assert.deepEqual(linux.log, ['No related test needs macOS: the tests run on Linux.']);
  assert.deepEqual(linux.append, [['/out', 'mac=false\n']]);
  // nothing to run is nothing that needs a Mac; outside Actions nothing is written
  const none = run(['--changed=abc'], { nothing: true });
  assert.deepEqual(none.log, ['No related test needs macOS: the tests run on Linux.']);
  assert.deepEqual(none.append, []);
});

test('any other arguments are refused with the usage', () => {
  for (const args of [[], ['--all', 'x'], ['--changed'], ['--changed='], ['--changed=a', '--all']])
    assert.equal(run(args).status, 2, args.join(' '));
});

test('the command line: --all lists the real tests; a failure is reported, not thrown', () => {
  const all = runScript('scripts/mac-only-tests.mjs', ['--all']);
  assert.equal(all.status, 0);
  assert.ok(all.stdout.split('\n').includes('tests/codexProvider.test.ts'));
  const bad = runScript('scripts/mac-only-tests.mjs', ['--changed=not-a-commit-anywhere']);
  assert.equal(bad.status, 1);
  assert.notEqual(bad.stderr, '');
  assert.equal(runScript('scripts/mac-only-tests.mjs', []).status, 2);
});
