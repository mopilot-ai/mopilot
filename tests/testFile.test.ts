// What counts as a test file for the Changes pane's "Hide test files" (shared/testFile.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTestFile } from '../shared/testFile.mjs';

test('the common conventions of the big languages are test files', () => {
  for (const p of [
    'src/a.test.ts',
    'src/a.spec.jsx',
    'a.e2e.mjs',
    'pkg/a_test.go',
    'test_a.py',
    'a/a_test.py',
    'conftest.py',
    'lib/a_test.rs',
    'a_test.cpp',
    'spec/models/user_spec.rb',
    'spec/support/helper.rb',
    'user_test.rb',
    'spec_helper.rb',
    'src/test/java/A.java',
    'UserTest.java',
    'UserTests.cs',
    'UserIT.java',
    'UserSpec.scala',
    'UserTests.swift',
    'UserTestCase.php',
    'AppTests/a.swift',
    'My.Tests/A.cs',
    '__tests__/a.ts',
    'tests/fixtures/data.json',
    'a\\tests\\b.txt',
    'pkg/testdata/x',
  ])
    assert.equal(isTestFile(p), true, p);
});

test('other files are not', () => {
  for (const p of [
    'src/a.ts',
    'contest/a.ts',
    'latest.py',
    'Contest.java',
    'spec/openapi.yaml',
    'docs/testing.md',
    'attest.go',
    'test.ts',
    'testimonials/a.tsx',
    'FITNESS.md',
    '',
  ])
    assert.equal(isTestFile(p), false, p);
});
