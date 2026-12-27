// Settings → General → Command line tool's installer (electron/cli/install.cjs): the client copied out of the app, a
// launcher that names this install's endpoint in ~/.local/bin (macOS, Linux) or %LOCALAPPDATA%\MoPilot\bin (Windows, with
// the user's Path), never over another program's `mopilot`, and taken off again with only what it put there.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { cliInstaller, cliPaths, launcherText, MARK, FILES, PATH_SCRIPT } = require('../electron/cli/install.cjs');
const ROOT = path.join(import.meta.dirname, '..');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-install-'));
  roots.push(r);
  return r;
};

test('the client files it copies exist in the app', () => {
  for (const f of FILES) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test('macOS and Linux: Install copies the client, writes an executable launcher, and Remove takes off only its own', async () => {
  const home = tmp();
  const userData = path.join(home, 'data');
  const env = { PATH: `/usr/bin:${home}/.local/bin/` };
  const i = cliInstaller({ platform: 'linux', home, env, appRoot: ROOT, userData, which: () => '/usr/bin/node' });
  assert.deepEqual(i.status(), {
    installed: false,
    outdated: false,
    conflict: false,
    other: null,
    link: false,
    path: path.join(home, '.local/bin/mopilot'),
    binDir: path.join(home, '.local/bin'),
    onPath: true,
    node: '/usr/bin/node',
  });
  const s = await i.install();
  assert.equal(s.installed, true);
  assert.equal(fs.statSync(s.path).mode & 0o777, 0o755);
  for (const f of FILES) assert.deepEqual(fs.readFileSync(path.join(userData, 'cli/lib', f)), fs.readFileSync(path.join(ROOT, f)));
  // the copy runs from its own folder: it reads the app's data folder name from the edition file copied with it
  const profile = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `console.log((await import(${JSON.stringify(pathToFileURL(path.join(userData, 'cli/lib/host/src/appCli.mjs')).href)})).PROFILE)`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(profile.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/edition.json'), 'utf8')).desktop.profile);
  const text = fs.readFileSync(s.path, 'utf8');
  assert.ok(text.includes(MARK));
  assert.ok(text.includes(`MOPILOT_CLI_ENDPOINT='${path.join(userData, 'cli/endpoint.json')}'`));
  // installed twice: the launcher is replaced, it is this app's
  assert.equal((await i.install()).installed, true);
  // just installed: nothing is out of date, so only Remove is offered
  assert.equal(i.status().outdated, false);
  // an older build's copy of the client, or an edited launcher, is out of date: Reinstall is offered, and puts it right
  const copy = path.join(userData, 'cli/lib', FILES[0]);
  fs.appendFileSync(copy, '\n// older');
  assert.equal(i.status().outdated, true);
  assert.equal((await i.install()).outdated, false);
  fs.writeFileSync(s.path, `${text}# edited\n`, { mode: 0o755 });
  assert.equal(i.status().outdated, true);
  await i.install();
  fs.rmSync(path.join(userData, 'cli/lib', FILES[1]));
  assert.equal(i.status().outdated, true, 'a missing file of the copy is out of date too');
  await i.install();
  assert.equal(i.status().outdated, false);
  const gone = await i.uninstall();
  assert.equal(gone.installed, false);
  assert.equal(fs.existsSync(s.path), false);
  assert.equal(fs.existsSync(path.join(userData, 'cli/lib')), false);
});

test('the launcher runs the copied client with the endpoint it names, under the PATH’s node', async () => {
  const home = tmp();
  const userData = path.join(home, "it's data");
  const i = cliInstaller({ platform: process.platform === 'win32' ? 'linux' : process.platform, home, env: {}, appRoot: ROOT, userData });
  const s = await i.install();
  if (process.platform === 'win32') return;
  // no app is running there: the client says so with its exit code
  let code = 0;
  let err = '';
  try {
    execFileSync(s.path, ['chat', 'list'], {
      env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (e: any) {
    code = e.status;
    err = e.stderr;
  }
  assert.equal(code, 3);
  assert.match(err, /MoPilot is not running/);
});

test('another program’s mopilot is never replaced or removed', async () => {
  const home = tmp();
  const bin = path.join(home, '.local/bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'mopilot'), '#!/bin/sh\necho theirs\n');
  const i = cliInstaller({ platform: 'darwin', home, env: { PATH: '/usr/bin' }, appRoot: ROOT, userData: path.join(home, 'd') });
  const s = i.status();
  assert.equal(s.conflict, true);
  assert.equal(s.onPath, false);
  assert.equal(s.node, null);
  await assert.rejects(i.install(), /another program's mopilot command/);
  await i.uninstall();
  assert.equal(fs.readFileSync(path.join(bin, 'mopilot'), 'utf8'), '#!/bin/sh\necho theirs\n');
  // one that can't be read is not this app's either
  fs.rmSync(path.join(bin, 'mopilot'));
  fs.mkdirSync(path.join(bin, 'mopilot'));
  assert.equal(i.status().conflict, true);
});

/** An in-memory file system with Windows paths. */
function memFs() {
  const files = new Map<string, Buffer | string>();
  const dirs = new Set<string>();
  return {
    files,
    dirs,
    existsSync: (p: string) => files.has(p) || dirs.has(p),
    lstatSync: (p: string) => {
      if (!files.has(p) && !dirs.has(p)) throw Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
      return { isSymbolicLink: () => false };
    },
    renameSync: (from: string, to: string) => {
      for (const f of [...files.keys()])
        if (f === from || f.startsWith(`${from}\\`)) {
          files.set(to + f.slice(from.length), files.get(f)!);
          files.delete(f);
        }
      if (dirs.delete(from)) dirs.add(to);
    },
    readFileSync: (p: string, enc?: string) => {
      if (files.has(p)) return enc ? String(files.get(p)) : files.get(p);
      if (fs.existsSync(p)) return fs.readFileSync(p);
      throw new Error(`ENOENT ${p}`);
    },
    writeFileSync: (p: string, data: any) => void files.set(p, data),
    mkdirSync: (p: string) => void dirs.add(p),
    chmodSync: () => {
      throw new Error('no chmod on Windows');
    },
    rmSync: (p: string) => {
      files.delete(p);
      for (const f of [...files.keys()]) if (f.startsWith(`${p}\\`)) files.delete(f);
      dirs.delete(p);
    },
  };
}

test('Windows: a mopilot.cmd in %LOCALAPPDATA%\\MoPilot\\bin, added to and taken off the user’s Path through PowerShell', async () => {
  const files = memFs();
  const runs: any[] = [];
  const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', Path: 'C:\\Windows' };
  const i = cliInstaller({
    platform: 'win32',
    home: 'C:\\Users\\a',
    env,
    appRoot: ROOT,
    userData: 'C:\\Users\\a\\AppData\\Roaming\\MoPilot Code',
    files,
    run: async (...a: any[]) => void runs.push(a),
  });
  assert.equal(i.paths.launcher, 'C:\\Users\\a\\AppData\\Local\\MoPilot\\bin\\mopilot.cmd');
  const s = await i.install();
  assert.equal(s.installed, true);
  assert.equal(s.onPath, true);
  assert.equal(s.restartTerminal, true);
  const cmd = String(files.files.get(i.paths.launcher));
  assert.ok(cmd.includes(`rem mopilot: ${MARK}`));
  assert.ok(cmd.includes('set "MOPILOT_CLI_ENDPOINT=C:\\Users\\a\\AppData\\Roaming\\MoPilot Code\\cli\\endpoint.json"'));
  assert.ok(cmd.includes('node "C:\\Users\\a\\AppData\\Roaming\\MoPilot Code\\cli\\lib\\host\\bin\\mopilot.mjs" %*'));
  assert.ok(files.files.has('C:\\Users\\a\\AppData\\Roaming\\MoPilot Code\\cli\\lib\\host\\src\\appCli.mjs'));
  assert.deepEqual(runs[0].slice(0, 2), ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PATH_SCRIPT]]);
  assert.equal(runs[0][2].env.MOPILOT_CLI_BIN, 'C:\\Users\\a\\AppData\\Local\\MoPilot\\bin');
  assert.equal(runs[0][2].env.MOPILOT_CLI_REMOVE, '0');
  // a Path that already has the folder (any case, a trailing slash) needs no restart
  const again = cliInstaller({
    platform: 'win32',
    home: 'C:\\Users\\a',
    env: { ...env, Path: 'c:\\users\\a\\appdata\\local\\mopilot\\bin\\;C:\\Windows' },
    appRoot: ROOT,
    userData: 'C:\\Users\\a\\AppData\\Roaming\\MoPilot Code',
    files,
    run: async (...a: any[]) => void runs.push(a),
  });
  assert.equal((await again.install()).restartTerminal, false);
  const gone = await again.uninstall();
  assert.equal(gone.installed, false);
  assert.equal(runs.at(-1)[2].env.MOPILOT_CLI_REMOVE, '1');
  // without a runner (none given) the Path is left to the user
  const bare = cliInstaller({ platform: 'win32', home: 'C:\\Users\\b', env: {}, appRoot: ROOT, userData: 'C:\\d', files });
  assert.equal(bare.paths.binDir, 'C:\\Users\\b\\AppData\\Local\\MoPilot\\bin');
  assert.equal((await bare.install()).installed, true);
});

test('a data folder a launcher can’t hold as it is is refused before anything is written', async () => {
  assert.throws(() => launcherText('win32', { script: 'C:\\a%b\\x.mjs', endpoint: 'C:\\e' }), /can't hold/);
  assert.throws(() => launcherText('linux', { script: '/a\nb', endpoint: '/e' }), /can't hold/);
  const files = memFs();
  const i = cliInstaller({ platform: 'win32', home: 'C:\\u', env: {}, appRoot: ROOT, userData: 'C:\\50%', files });
  await assert.rejects(i.install(), /can't hold/);
  assert.equal(files.files.size, 0);
});

test('cliPaths uses the process’s own home and environment by default', () => {
  const p = cliPaths({ userData: '/d' });
  assert.equal(p.endpoint, path.join('/d', 'cli', 'endpoint.json'));
  const i = cliInstaller({ appRoot: ROOT, userData: tmp() });
  assert.equal(typeof i.status().onPath, 'boolean');
});
