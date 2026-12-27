// A test that needs the PR check's mac job never branches on a literal CPU architecture, so it means the same on arm64 and Intel pools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// a skip or an if on process.arch compared with 'arm64' or 'x64': a test only one pool runs. A mapping such as
// `process.arch === 'x64' ? 'x86_64' : process.arch` means the same on both and is not matched.
const LITERAL_ARCH =
  /(?:skip\s*:|\bskip\(|\bif\s*\().*(?:process\.arch\s*[!=]==?\s*['"`](?:arm64|x64)|['"`](?:arm64|x64)['"`]\s*[!=]==?\s*process\.arch)/;

test('no macOS-only unit test depends on a literal architecture (#5213)', () => {
  const files = execFileSync('node', ['scripts/mac-only-tests.mjs', '--all'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(files.length > 10, 'the macOS-only tests are discovered');
  for (const file of files)
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), LITERAL_ARCH, `${file}: runs on macos-15 and macos-15-intel`);
});

test('the guard recognises both comparison orders', () => {
  for (const code of [
    "{ skip: process.arch === 'arm64' }",
    'if (process.arch!=="x64") return',
    "if ('x64' === process.arch)",
    'it.skip(`arm64` !== process.arch)',
  ])
    assert.match(code, LITERAL_ARCH);
  assert.doesNotMatch("process.arch === expected; arch: 'arm64'", LITERAL_ARCH);
  assert.doesNotMatch("const cpu = process.arch === 'x64' ? 'x86_64' : process.arch;", LITERAL_ARCH);
});
