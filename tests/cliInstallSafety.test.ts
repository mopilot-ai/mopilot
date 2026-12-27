// The installer's care for what is already there (electron/cli/install.cjs): never write through a link, never replace
// or remove another edition's launcher (and say whose it is), each file written whole and a failed install put back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cliInstaller, launcherEndpoint, editionOf, launcherText, MARK } = require('../electron/cli/install.cjs');
const ROOT = path.join(import.meta.dirname, '..');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-safety-'));
  roots.push(r);
  return r;
};
const make = (home: string, userData: string, extra: any = {}) =>
  cliInstaller({ platform: 'linux', home, env: { PATH: '' }, appRoot: ROOT, userData, ...extra });

test('a launcher that is a link is never written through or removed', async () => {
  const home = tmp();
  const bin = path.join(home, '.local/bin');
  fs.mkdirSync(bin, { recursive: true });
  const target = path.join(home, 'elsewhere');
  fs.writeFileSync(target, 'precious');
  fs.symlinkSync(target, path.join(bin, 'mopilot'));
  const i = make(home, path.join(home, 'data'));
  assert.equal(i.status().conflict, true);
  await assert.rejects(i.install(), /is a link/);
  await i.uninstall();
  assert.equal(fs.readFileSync(target, 'utf8'), 'precious');
  assert.ok(fs.lstatSync(path.join(bin, 'mopilot')).isSymbolicLink());
  assert.deepEqual(
    fs.readdirSync(bin).filter((f) => f.includes('.tmp')),
    [],
  );
});

test('another edition’s launcher is named, left in place on Install and on Remove', async () => {
  const home = tmp();
  const stable = make(home, path.join(home, 'Library', 'MoPilot Code'));
  await stable.install();
  const dogfood = make(home, path.join(home, 'Library', 'MoPilot Dogfood'));
  const status = dogfood.status();
  assert.deepEqual([status.installed, status.conflict, status.other], [false, false, 'MoPilot Code']);
  await assert.rejects(dogfood.install(), /belongs to MoPilot Code/);
  await dogfood.uninstall();
  assert.equal(stable.status().installed, true, 'the other edition’s command is still there');
  // its own client copy is the one Remove takes away
  assert.equal(fs.existsSync(path.join(home, 'Library', 'MoPilot Dogfood', 'cli', 'lib')), false);
  assert.equal(fs.existsSync(path.join(home, 'Library', 'MoPilot Code', 'cli', 'lib')), true);
});

test('launcherEndpoint reads either launcher’s own line, and an edition is named by its data folder', () => {
  const sh = launcherText('linux', { script: '/s', endpoint: "/d/it's data/cli/endpoint.json" });
  assert.equal(launcherEndpoint(sh), "/d/it's data/cli/endpoint.json");
  assert.equal(
    launcherEndpoint(launcherText('win32', { script: 'C:\\s', endpoint: 'C:\\d\\MoPilot Code\\cli\\endpoint.json' })),
    'C:\\d\\MoPilot Code\\cli\\endpoint.json',
  );
  assert.equal(launcherEndpoint('#!/bin/sh\n'), null);
  assert.equal(editionOf('C:\\d\\MoPilot Code\\cli\\endpoint.json'), 'MoPilot Code');
  assert.equal(editionOf('endpoint.json'), 'another MoPilot');
  assert.ok(MARK);
});

test('a launcher that names no endpoint is this app’s to replace', async () => {
  const home = tmp();
  const bin = path.join(home, '.local/bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'mopilot'), `#!/bin/sh\n# mopilot: ${MARK}\nexit 0\n`);
  const i = make(home, path.join(home, 'data'));
  assert.equal(i.status().other, null);
  assert.equal((await i.install()).installed, true);
});

test('a failed install puts back what was there, and removes what it made', async () => {
  const home = tmp();
  const userData = path.join(home, 'data');
  const bin = path.join(home, '.local/bin');
  // nothing there: a launcher that can't be put in place leaves no client copy and no temporary file
  const failing = make(home, userData, {
    files: {
      ...fs,
      renameSync: (from: string, to: string) => {
        if (to.endsWith('/mopilot')) throw new Error('rename failed');
        return fs.renameSync(from, to);
      },
    },
  });
  await assert.rejects(failing.install(), /rename failed/);
  assert.equal(fs.existsSync(path.join(userData, 'cli', 'lib')), false);
  assert.deepEqual(fs.readdirSync(bin), []);
  assert.deepEqual(fs.readdirSync(path.join(userData, 'cli')), []);
  // a working install, then a failing one over it: the launcher and the copy that were there stay
  await make(home, userData).install();
  const before = fs.readFileSync(path.join(bin, 'mopilot'), 'utf8');
  await assert.rejects(failing.install(), /rename failed/);
  assert.equal(fs.readFileSync(path.join(bin, 'mopilot'), 'utf8'), before);
  assert.ok(fs.existsSync(path.join(userData, 'cli', 'lib', 'host', 'bin', 'mopilot.mjs')));
  assert.deepEqual(
    fs.readdirSync(bin).filter((f) => f.includes('.tmp')),
    [],
  );
  // a client file the app lacks fails before anything is placed
  const home2 = tmp();
  const missing = make(home2, path.join(home2, 'other'), { appRoot: path.join(home2, 'no-app') });
  await assert.rejects(missing.install(), /ENOENT/);
  assert.equal(fs.existsSync(path.join(home2, 'other', 'cli', 'lib')), false);
});

test('Windows: a Path that cannot be edited puts the install back', async () => {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const mem: any = {
    existsSync: (p: string) => files.has(p) || dirs.has(p),
    lstatSync: (p: string) => {
      if (!files.has(p) && !dirs.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { isSymbolicLink: () => false };
    },
    readFileSync: (p: string, enc?: string) => (files.has(p) ? files.get(p) : fs.readFileSync(p, enc as any)),
    writeFileSync: (p: string, d: any) => void files.set(p, String(d)),
    mkdirSync: (p: string) => void dirs.add(p),
    chmodSync: () => undefined,
    renameSync: (from: string, to: string) => {
      for (const f of [...files.keys()])
        if (f === from || f.startsWith(`${from}\\`)) {
          files.set(to + f.slice(from.length), files.get(f)!);
          files.delete(f);
        }
    },
    rmSync: (p: string) => {
      files.delete(p);
      for (const f of [...files.keys()]) if (f.startsWith(`${p}\\`)) files.delete(f);
    },
  };
  const i = cliInstaller({
    platform: 'win32',
    home: 'C:\\u',
    env: {},
    appRoot: ROOT,
    userData: 'C:\\d',
    files: mem,
    run: async () => {
      throw new Error('powershell failed');
    },
  });
  await assert.rejects(i.install(), /powershell failed/);
  assert.deepEqual([...files.keys()], []);
});

test('the old client copy is put back when the new one does not get in place, and nothing is left aside', async () => {
  const home = tmp();
  const userData = path.join(home, 'data');
  const good = make(home, userData);
  await good.install();
  const lib = path.join(userData, 'cli', 'lib');
  const before = fs.readFileSync(path.join(lib, 'host/bin/mopilot.mjs'), 'utf8');
  const failing = make(home, userData, {
    files: {
      ...fs,
      existsSync: fs.existsSync,
      readFileSync: fs.readFileSync,
      writeFileSync: fs.writeFileSync,
      mkdirSync: fs.mkdirSync,
      chmodSync: fs.chmodSync,
      rmSync: fs.rmSync,
      lstatSync: fs.lstatSync,
      renameSync: (from: string, to: string) => {
        if (to === lib && from.endsWith('.new')) throw new Error('rename failed');
        return fs.renameSync(from, to);
      },
    },
  });
  await assert.rejects(failing.install(), /rename failed/);
  assert.equal(fs.readFileSync(path.join(lib, 'host/bin/mopilot.mjs'), 'utf8'), before, 'the working copy came back');
  assert.deepEqual(
    fs.readdirSync(path.dirname(lib)).filter((f) => /\.(new|old)$/.test(f)),
    [],
  );
  assert.equal(good.status().installed, true);
});

test('a launcher place that can’t be inspected is treated as another program’s, never written over', async () => {
  const home = tmp();
  const i = make(home, path.join(home, 'data'), {
    files: {
      ...fs,
      existsSync: fs.existsSync,
      lstatSync: () => {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    },
  });
  assert.equal(i.status().conflict, true);
  await assert.rejects(i.install(), /another program's/);
});
