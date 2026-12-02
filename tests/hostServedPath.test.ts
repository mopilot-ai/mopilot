// The PATH a serving Host runs with (host/src/agentInstall.mjs servedPath): the login shell's first, so an agent the person installed after the Host was installed — opencode's ~/.opencode/bin, a later nvm, Homebrew — is the one found, then the PATH it was started with, then its own installs (B: order, fallback, resolution).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { servedPath, toolsDir } from '../host/src/agentInstall.mjs';
// @ts-ignore: plain ESM without declarations
import { which } from '../host/src/acp.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-served-path-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

test('B: a serving Host reads the login shell PATH first, then the one it was started with, then its own installs', () => {
  const asked: any[] = [];
  const env = { PATH: '/usr/bin:/data/tools/bin', SHELL: '/bin/zsh' };
  const p = servedPath({
    env,
    dataDir: '/data',
    platform: 'linux',
    shellPath: (o: any) => (asked.push(o), '/home/me/.opencode/bin:/usr/bin'),
  });
  assert.deepEqual(asked, [{ env, platform: 'linux' }]);
  // where the person's own opencode (~/.opencode/bin) comes before the copy this Host installed in tools/bin
  assert.deepEqual(p.split(path.delimiter), ['/home/me/.opencode/bin', '/usr/bin', '/data/tools/bin', path.dirname(process.execPath)]);
});

test('B: with no login shell to ask, a serving Host keeps the PATH it was started with', () => {
  const p = servedPath({
    env: { PATH: '/opt/bin:/usr/bin' },
    dataDir: '/data',
    platform: 'linux',
    shellPath: (/** @type {any} */ o) => o.env.PATH ?? '',
  });
  const dirs = p.split(path.delimiter);
  assert.deepEqual(dirs.slice(0, 2), ['/opt/bin', '/usr/bin']);
  assert.deepEqual(dirs.slice(2), ['/data/tools/bin', path.dirname(process.execPath)]);
});

test('B: a serving Host that was started with no PATH at all still runs the login shell folders', () => {
  // no platform either: the read falls back to this one, as a Host's own start does
  const p = servedPath({ env: {}, dataDir: '/data', shellPath: () => '/own/bin' });
  assert.deepEqual(p.split(path.delimiter), ['/own/bin', '/data/tools/bin', path.dirname(process.execPath)]);
});

test("B: the PATH a serving Host runs with finds the person's own opencode before the one this Host installed", () => {
  const dataDir = path.join(base, 'data');
  const installed = path.join(toolsDir(dataDir), 'bin');
  const own = path.join(base, 'own-bin');
  fs.mkdirSync(installed, { recursive: true });
  fs.mkdirSync(own, { recursive: true });
  for (const dir of [installed, own]) fs.writeFileSync(path.join(dir, 'opencode'), '', { mode: 0o755 });
  const p = servedPath({ env: { PATH: '/usr/bin:/bin' }, dataDir, platform: 'linux', shellPath: () => own });
  assert.equal(which('opencode', { PATH: p }), path.join(own, 'opencode'));
  // without the shell's folders the Host would have found only the copy it installed itself
  assert.equal(which('opencode', { PATH: path.join(toolsDir(dataDir), 'bin') }), path.join(installed, 'opencode'));
});
