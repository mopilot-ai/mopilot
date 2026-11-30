// The Windows computer-use helper in a Windows package: the folder the release publishes ships as resources/computer-use,
// where main looks for it, a package without it still builds and says so, and its exe and libraries are what is signed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { HELPER_EXE, HELPER_RESOURCE, helperFilesToSign, helperResources, helperVendorDir } from '../scripts/windows-helper-package.mjs';

const require = createRequire(import.meta.url);
const { WINDOWS_HELPER_EXE, windowsHelperPath } = require('../electron/capabilities/computerLaunch.cjs');

test('the packaged helper is where main looks for it', () => {
  assert.equal(HELPER_EXE, WINDOWS_HELPER_EXE);
  assert.equal(
    windowsHelperPath({ packaged: true, resourcesPath: '/res', repoRoot: '/r' }),
    path.join('/res', HELPER_RESOURCE, HELPER_EXE),
  );
  assert.equal(helperVendorDir('x64', '/repo'), path.join('/repo', 'build', 'vendor', 'win32-x64', 'computer-use'));
});

test('a Windows package carries the published helper; one without it builds and says so; other systems carry none', () => {
  const logs: string[] = [];
  const log = (s: string) => logs.push(s);
  const dir = helperVendorDir('x64', '/repo');
  assert.deepEqual(
    helperResources({ platform: 'win32', arch: 'x64', root: '/repo', exists: (p) => p === path.join(dir, HELPER_EXE), log }),
    [dir],
  );
  assert.deepEqual(helperResources({ platform: 'win32', arch: 'arm64', root: '/repo', exists: () => false, log }), []);
  assert.deepEqual(helperResources({ platform: 'darwin', arch: 'arm64', exists: () => assert.fail('not asked'), log }), []);
  assert.deepEqual(logs, [
    `Windows computer-use helper ${dir}`,
    `The package carries no Windows computer-use helper: none was published in ${helperVendorDir('arm64', '/repo')}.`,
  ]);
  // the defaults read this checkout, which has published no helper
  assert.deepEqual(helperResources({ platform: 'win32', arch: 'x64', log: () => {} }), []);
});

test("what is signed: the helper's exe and libraries in the app folder, nothing else, none without a helper", () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'win-helper-'));
  try {
    assert.deepEqual(helperFilesToSign(app), []);
    const res = path.join(app, 'resources', 'computer-use');
    fs.mkdirSync(res, { recursive: true });
    for (const f of [
      'MoPilotComputerUse.exe',
      'MoPilotComputerUse.dll',
      'MoPilot.ComputerUse.Core.dll',
      'MoPilotComputerUse.runtimeconfig.json',
      'x.deps.json',
    ])
      fs.writeFileSync(path.join(res, f), '');
    assert.deepEqual(
      helperFilesToSign(app),
      ['MoPilot.ComputerUse.Core.dll', 'MoPilotComputerUse.dll', 'MoPilotComputerUse.exe'].map((f) => path.join(res, f)),
    );
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});
