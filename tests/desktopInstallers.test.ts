// The Windows and Linux self-update installers: which installs qualify, package and signature checks, .deb unpacking and the helper's swap and rollback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  verifyPackage,
  packageMatches,
  helperStage,
  scratchFolders,
  confirmStarted,
  HEALTH_FILE,
} = require('../electron/updates/desktopStage.cjs');
const { windowsInstaller, authenticode, checkSigner } = require('../electron/updates/windowsInstaller.cjs');
const { linuxInstaller, debData, unpackDeb, HELPER: LINUX_HELPER } = require('../electron/updates/linuxInstaller.cjs');
// this edition's names, as its installers and packages carry them
const { name: NAME, linuxExecutable: EXE, artifactPrefix: PREFIX } = require('../shared/edition.json').desktop;

const tmp = () => nodeFs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-desktop-update-'));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const signal = () => new AbortController().signal;
/** A spawned helper that starts (or fails to). */
function launcher(fail?: Error) {
  const launched: any[] = [];
  const launch = (command: string, args: string[], options: object) => {
    const child: any = Object.assign(new EventEmitter(), { unref: () => launched.push('unref') });
    launched.push([command, args, options]);
    queueMicrotask(() => (fail ? child.emit('error', fail) : child.emit('spawn')));
    return child;
  };
  return { launch, launched };
}

test('a package installs only with the checksum the feed names, and only when the download matches it', async () => {
  const dir = tmp();
  const file = path.join(dir, 'pkg');
  nodeFs.writeFileSync(file, 'package');
  const good = { url: 'https://example.com/p', sha256: sha(Buffer.from('package')), size: 7 };
  await verifyPackage(file, good);
  assert.equal(await packageMatches(file, { ...good, size: 8 }), false);
  await assert.rejects(verifyPackage(file, { url: good.url }), (error: any) => {
    assert.match(error.message, /did not name the package's checksum.*https:\/\/example.com\/p/);
    return error.offerPackage === true;
  });
  await assert.rejects(verifyPackage(file, { ...good, sha256: 'B'.repeat(64) }), /did not name/);
  await assert.rejects(verifyPackage(file, { ...good, size: 1.5 }), /did not name/);
  await assert.rejects(verifyPackage(file, { ...good, sha256: 'c'.repeat(64) }), /did not match its published checksum/);
});

const scripts: string[] = [];
/** Fakes PowerShell's Authenticode answer for the installer and the running app. */
const signatures =
  (answer: string | Error) => (_cmd: string, args: string[], _o: object, cb: (error: Error | null, out?: string) => void) => {
    scripts.push(args.at(-1) as string);
    return answer instanceof Error ? cb(answer) : cb(null, answer);
  };

test('a staged helper starts detached only for a restart, once, and a cancelled stage removes its scratch folder', async () => {
  const scratch = path.join(tmp(), 'scratch');
  nodeFs.mkdirSync(scratch);

  const { launch, launched } = launcher();
  const stage = helperStage({ command: '/bin/sh', args: ['install.sh'], scratch, launch });
  assert.equal(stage.ready(), true);
  await assert.rejects(stage.commit(false), /no longer available/);
  await stage.commit(true);
  assert.deepEqual(launched, [
    ['/bin/sh', ['install.sh'], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }],
    'unref',
  ]);
  assert.equal(stage.ready(), false);
  await assert.rejects(stage.commit(true), /no longer available/);
  // a committed stage keeps the files its helper runs from
  stage.cancel();
  assert.equal(nodeFs.existsSync(scratch), true);

  const failed = helperStage({ command: 'missing', args: [], scratch, launch: launcher(new Error('ENOENT')).launch });
  await assert.rejects(failed.commit(true), /ENOENT/);

  const cancelled = helperStage({ command: 'x', args: [], scratch });
  cancelled.cancel();
  cancelled.cancel();
  assert.equal(cancelled.ready(), false);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(nodeFs.existsSync(scratch), false);

  // a scratch folder that cannot be removed is noted, not thrown
  const stuck = helperStage({
    command: 'x',
    args: [],
    scratch,
    disk: { promises: { rm: async () => Promise.reject(new Error('EBUSY')) } },
  });
  stuck.cancel();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test('a newer stage is prepared beside the one it replaces, and each folder goes only once no live stage holds it', async () => {
  const base = path.join(tmp(), 'update-install');
  nodeFs.mkdirSync(path.join(base, 'from-an-earlier-run'), { recursive: true });
  const folders = scratchFolders(base);
  const first = await folders.stage(async (dir: string) => (nodeFs.writeFileSync(path.join(dir, 'setup.exe'), '1'), dir));
  assert.deepEqual(nodeFs.readdirSync(base), [path.basename(first)]);
  // the replacement is built while the first still holds its files, and keeps them when it fails
  await assert.rejects(
    folders.stage(async () => Promise.reject(new Error('signature'))),
    /signature/,
  );
  const second = await folders.stage(async (dir: string) => dir);
  assert.notEqual(second, first);
  assert.deepEqual(nodeFs.readdirSync(base).sort(), [path.basename(first), path.basename(second)].sort());
  assert.equal(nodeFs.readFileSync(path.join(first, 'setup.exe'), 'utf8'), '1');
  // once the first is retired, its folder is no one's: the next stage clears it
  folders.release(first);
  await folders.stage(async (dir: string) => dir);
  assert.equal(nodeFs.existsSync(first), false);
  assert.equal(nodeFs.existsSync(second), true);

  // a leftover and a failed stage whose folders cannot be removed are noted: the build still runs, and its failure is its own
  const stuck = scratchFolders(base, { promises: { ...nodeFs.promises, rm: async () => Promise.reject(new Error('EBUSY')) } });
  await assert.rejects(
    stuck.stage(async () => Promise.reject(new Error('unpack'))),
    /unpack/,
  );
});

test('a Windows stage replaced by a newer one keeps the newer installer when the older is cancelled', async () => {
  const { app, userData } = windowsInstall();
  const subject = 'CN=MoPilot LLC';
  const installer = windowsInstaller(app, {
    platform: 'win32',
    launch: launcher().launch,
    run: signatures(`Valid|${subject}\nValid|${subject}`),
  });
  const download = path.join(tmp(), 'download.zip');
  nodeFs.writeFileSync(download, 'setup');
  const update = { url: 'https://example.com/MoPilot-Setup.exe', sha256: sha(Buffer.from('setup')), size: 5 };
  const older = await installer.prepare(download, '2.0.0', signal(), null, update);
  const newer = await installer.prepare(download, '2.1.0', signal(), null, update);
  // electron/updates/prepare.cjs cancels the replaced stage only after the newer one is ready
  older.cancel();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const base = path.join(userData, 'update-install');
  const [left] = nodeFs.readdirSync(base);
  assert.deepEqual(nodeFs.readdirSync(path.join(base, left)).sort(), [`${PREFIX}-Setup-2.1.0.exe`, 'install.ps1']);
  assert.equal(newer.ready(), true);
});

test('the new version confirms it started only to the helper waiting for that version, and a rollback is remembered', () => {
  const userData = tmp();
  const file = path.join(userData, HEALTH_FILE);
  const read = () => JSON.parse(nodeFs.readFileSync(file, 'utf8'));
  assert.equal(confirmStarted(userData, '2.0.0'), null);
  assert.equal(nodeFs.existsSync(file), false);
  nodeFs.writeFileSync(file, JSON.stringify({ version: '2.0.0', state: 'waiting' }));
  assert.equal(confirmStarted(userData, '2.0.0'), null);
  assert.deepEqual(read(), { version: '2.0.0', state: 'started' });
  // the old version after a rollback learns which version failed, at every start until another install
  nodeFs.writeFileSync(file, JSON.stringify({ version: '2.0.0', state: 'rolled-back' }));
  assert.equal(confirmStarted(userData, '1.0.0'), '2.0.0');
  assert.equal(confirmStarted(userData, '1.0.0'), '2.0.0');
  // a later start, the failed version installed by hand since, a different version and a corrupt record are finished with
  for (const record of [
    '{"version":"2.0.0","state":"started"}',
    '{"version":"2.0.0","state":"rolled-back"}',
    '{"version":3,"state":"rolled-back"}',
    '{"version":"3.0.0","state":"waiting"}',
    '{',
  ]) {
    nodeFs.writeFileSync(file, record);
    assert.equal(confirmStarted(userData, '2.0.0'), null, record);
    assert.equal(nodeFs.existsSync(file), false, record);
  }
  // an unreadable record is noted, not thrown
  assert.equal(
    confirmStarted(path.join(file, 'not-a-dir'), '2.0.0', {
      readFileSync: () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    }),
    null,
  );
});

test('Authenticode: the installer must be validly signed by the same signer as the signed running app', async () => {
  const subject = 'CN=MoPilot LLC, O=MoPilot LLC, C=US';
  const files = ["C:\\Users\\O'Neil\\setup.exe", 'C:\\app.exe'];
  assert.deepEqual(await authenticode(files, signatures(`Valid|${subject}\r\nValid|${subject}\r\n`)), [
    { status: 'Valid', subject },
    { status: 'Valid', subject },
  ]);
  // a quote in a path stays inside its PowerShell literal
  assert.match(scripts.at(-1) as string, /-LiteralPath 'C:\\Users\\O''Neil\\setup\.exe'; .* -LiteralPath 'C:\\app\.exe'; /);
  await assert.rejects(authenticode(files, signatures(new Error('timed out'))), /Could not read the update's signature: timed out/);
  await assert.rejects(authenticode(files, signatures('Valid|x')), /Could not read the update's signature\.$/);
  await assert.rejects(authenticode(files, signatures('Valid|x\nnonsense')), /Could not read the update's signature\.$/);

  await checkSigner(...files, 'https://u', signatures(`Valid|${subject}\nValid|${subject}`));
  await assert.rejects(checkSigner(...files, 'https://u', signatures(`Valid|${subject}\nNotSigned|`)), (error: any) => {
    // an unsigned build is offered the package instead
    assert.match(error.message, /not signed, so it cannot.*https:\/\/u/);
    return error.offerPackage === true;
  });
  await assert.rejects(checkSigner(...files, 'https://u', signatures(`Valid|${subject}\nValid|`)), /not signed, so it cannot/);
  await assert.rejects(
    checkSigner(...files, 'https://u', signatures(`HashMismatch|${subject}\nValid|${subject}`)),
    /not signed by MoPilot/,
  );
  await assert.rejects(checkSigner(...files, 'https://u', signatures(`Valid|CN=Someone Else\nValid|${subject}`)), /not signed by MoPilot/);
});

/** A per-user NSIS install: the app and its uninstaller in a folder of a writable parent. */
function windowsInstall() {
  const root = tmp();
  const dir = path.join(root, 'Programs', NAME);
  nodeFs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, `${NAME}.exe`);
  nodeFs.writeFileSync(exe, '');
  nodeFs.writeFileSync(path.join(dir, `Uninstall ${NAME}.exe`), '');
  const userData = path.join(root, 'userData');
  return { exe, dir, userData, app: { getPath: (name: string) => (name === 'exe' ? exe : userData) } };
}

test('only a per-user NSIS install on Windows stages its own update', () => {
  const { app, dir } = windowsInstall();
  assert.equal(windowsInstaller(app, { platform: 'linux' }), null);
  assert.equal(windowsInstaller({ getPath: () => 'relative\\MoPilot.exe' }, { platform: 'win32' }), null);
  assert.equal(windowsInstaller({ getPath: () => undefined }, { platform: 'win32' }), null);
  assert.equal(windowsInstaller(app, { platform: 'win32' })?.restartOnly, true);
  // Windows' access check reads only the read-only attribute: Program Files is refused only by a real write
  const programFiles = {
    ...nodeFs,
    mkdtempSync: () => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    },
  };
  assert.equal(windowsInstaller(app, { platform: 'win32', disk: programFiles }), null);
  assert.deepEqual(nodeFs.readdirSync(dir).sort(), [`${NAME}.exe`, `Uninstall ${NAME}.exe`]);
  nodeFs.rmSync(path.join(dir, `Uninstall ${NAME}.exe`));
  assert.equal(windowsInstaller(app, { platform: 'win32' }), null);
});

test('a Windows update copies the checked, signed installer and hands the helper the install it replaces', async () => {
  const { app, exe, dir, userData } = windowsInstall();
  const subject = 'CN=MoPilot LLC';
  const { launch, launched } = launcher();
  const installer = windowsInstaller(app, { platform: 'win32', launch, run: signatures(`Valid|${subject}\nValid|${subject}`), pid: 4242 });
  const download = path.join(tmp(), 'download.zip');
  nodeFs.writeFileSync(download, 'setup');
  const update = { url: 'https://example.com/MoPilot-Setup.exe', sha256: sha(Buffer.from('setup')), size: 5 };
  const stage = await installer.prepare(download, '2.0.0', signal(), null, update);
  const [scratch] = nodeFs.readdirSync(path.join(userData, 'update-install')).map((name) => path.join(userData, 'update-install', name));
  const setup = path.join(scratch, `${PREFIX}-Setup-2.0.0.exe`);
  assert.equal(nodeFs.readFileSync(setup, 'utf8'), 'setup');
  assert.match(
    nodeFs.readFileSync(path.join(scratch, 'install.ps1'), 'utf8'),
    /Start-Process -FilePath \$Installer -ArgumentList @\('\/S', '--updated', "\/D=\$InstallDir"\)/,
  );
  await stage.commit(true);
  const [command, args] = launched[0];
  assert.equal(command, 'powershell.exe');
  const named = (flag: string) => args[args.indexOf(flag) + 1];
  assert.deepEqual(['-File', '-AppPid', '-Installer', '-InstallDir', '-Exe', '-Health', '-Version'].map(named), [
    path.join(scratch, 'install.ps1'),
    '4242',
    setup,
    dir,
    exe,
    path.join(userData, HEALTH_FILE),
    '2.0.0',
  ]);

  // an installer signed by anyone else, a damaged download and a retired check never reach the helper
  const forged = windowsInstaller(app, { platform: 'win32', launch, run: signatures(`Valid|CN=Else\nValid|${subject}`) });
  await assert.rejects(forged.prepare(download, '2.0.0', signal(), null, update), /not signed by MoPilot/);
  await assert.rejects(installer.prepare(download, '2.0.0', signal(), null, { ...update, size: 6 }), /did not match/);
  const aborted = new AbortController();
  aborted.abort(new Error('retired'));
  await assert.rejects(installer.prepare(download, '2.0.0', aborted.signal, null, update), /retired/);
  assert.equal(launched.length, 2);
});

/** An ar member header: name, then the fixed-width fields a .deb's tools write. */
const member = (name: string, body: Buffer) =>
  Buffer.concat([
    Buffer.from(
      `${name.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(body.length).padEnd(10)}\`\n`,
      'latin1',
    ),
    body,
    body.length % 2 ? Buffer.from('\n') : Buffer.alloc(0),
  ]);
const ar = (...members: Buffer[]) => Buffer.concat([Buffer.from('!<arch>\n'), ...members]);

/** A .deb of the app as electron-builder lays it out under /opt, its sandbox helper setuid as the package ships it. */
function deb(dir: string, { app = true } = {}) {
  const src = path.join(dir, 'src');
  const opt = path.join(src, 'opt', NAME);
  nodeFs.mkdirSync(opt, { recursive: true });
  if (app) nodeFs.writeFileSync(path.join(opt, EXE), '#!/bin/sh\n', { mode: 0o755 });
  nodeFs.writeFileSync(path.join(opt, 'chrome-sandbox'), '', { mode: 0o755 });
  nodeFs.chmodSync(path.join(opt, 'chrome-sandbox'), 0o4755);
  const data = path.join(dir, 'data.tar');
  execFileSync('tar', ['-cf', data, '-C', src, '.']);
  const file = path.join(dir, 'MoPilot.deb');
  nodeFs.writeFileSync(
    file,
    ar(
      member('debian-binary', Buffer.from('2.0\n')),
      member('control.tar.gz/', Buffer.from('odd')),
      member('data.tar', nodeFs.readFileSync(data)),
    ),
  );
  return file;
}

test('a .deb is read as an ar archive and a damaged one is refused before anything is unpacked', async () => {
  const dir = tmp();
  const write = (bytes: Buffer) => {
    const file = path.join(dir, `f${Math.random()}`);
    nodeFs.writeFileSync(file, bytes);
    return file;
  };
  const found = await debData(
    write(
      ar(
        member('debian-binary', Buffer.from('2.0\n')),
        member('control.tar.xz', Buffer.from('abc')),
        member('data.tar.xz', Buffer.from('xz')),
      ),
    ),
  );
  assert.deepEqual(found, { name: 'data.tar.xz', start: 8 + 64 + 60 + 4 + 60, size: 2 });
  await assert.rejects(debData(write(Buffer.from('PK\u0003\u0004 not a deb'))), /not an ar archive/);
  await assert.rejects(debData(write(ar(member('debian-binary', Buffer.from('2.0\n'))))), /no data archive/);
  const damaged = ar(member('data.tar', Buffer.from('x')));
  damaged.write('-1        ', 8 + 48, 'latin1');
  await assert.rejects(debData(write(damaged)), /damaged member header/);
  const badMagic = ar(member('data.tar', Buffer.from('x')));
  badMagic.write('xx', 8 + 58, 'latin1');
  await assert.rejects(debData(write(badMagic)), /damaged member header/);
  await assert.rejects(debData(write(ar(member('data.tar', Buffer.from('abcdef'))).subarray(0, 8 + 60 + 3))), /truncated member/);
  await assert.rejects(unpackDeb(write(Buffer.from('nope')), path.join(dir, 'root')), /not a readable package \(not an ar archive\)/);

  const failing = (_cmd: string, _args: string[], _o: object, cb: (error: Error, out: string, err?: string) => void) =>
    cb(new Error('exit 2'), '', 'tar: xz: Cannot exec');
  await assert.rejects(
    unpackDeb(deb(path.join(dir, 'a')), path.join(dir, 'a', 'root'), { run: failing }),
    /Could not unpack the update: tar: xz: Cannot exec/,
  );
  const silent = (_cmd: string, _args: string[], _o: object, cb: (error: Error, out: string) => void) => cb(new Error('exit 2'), '');
  nodeFs.mkdirSync(path.join(dir, 'b'));
  await assert.rejects(
    unpackDeb(deb(path.join(dir, 'b')), path.join(dir, 'b', 'root'), { run: silent }),
    /Could not unpack the update: exit 2/,
  );
});

/** An unpacked .tar.gz in a folder the user owns. */
function linuxInstall() {
  const root = tmp();
  const dir = path.join(root, 'MoPilot-1.0.0-x64');
  nodeFs.mkdirSync(dir);
  const exe = path.join(dir, EXE);
  nodeFs.writeFileSync(exe, '#!/bin/sh\n', { mode: 0o755 });
  const userData = path.join(root, 'userData');
  return { root, dir, exe, userData, app: { getPath: (name: string) => (name === 'exe' ? exe : userData) } };
}

test('only a user-owned .tar.gz install on Linux stages its own update; a .deb is the package manager’s', () => {
  const { app, dir, exe } = linuxInstall();
  const qualifies = (o: object = {}, a: any = app) => linuxInstaller(a, { platform: 'linux', env: {}, ...o });
  assert.equal(qualifies()?.restartOnly, true);
  assert.equal(qualifies({ platform: 'win32' }), null);
  assert.equal(qualifies({ env: { APPIMAGE: '/x/MoPilot.AppImage' } }), null);
  assert.equal(qualifies({}, { getPath: () => path.join(dir, 'electron') }), null);
  assert.equal(qualifies({}, { getPath: () => EXE }), null);
  const disk = (o: object) => ({ ...nodeFs, ...o });
  const dpkg = (list: string) =>
    disk({
      readFileSync: (file: string, ...rest: any[]) => (file.startsWith('/var/lib/dpkg/') ? list : nodeFs.readFileSync(file, ...rest)),
    });
  assert.equal(qualifies({ disk: dpkg(`/opt/${NAME}\n${exe}\n`) }), null);
  assert.equal(qualifies({ disk: dpkg(`/opt/${NAME}/${EXE}\n`) })?.restartOnly, true);
  const denied = (target: string) =>
    disk({
      accessSync: (file: string, mode: number) => {
        if (file === target) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return nodeFs.accessSync(file, mode);
      },
    });
  assert.equal(qualifies({ disk: denied(dir) }), null);
  assert.equal(qualifies({ disk: denied(path.dirname(dir)) }), null);
  const sandbox = (uid: number, mode: number) => disk({ statSync: () => ({ uid, mode }) });
  assert.equal(qualifies({ disk: sandbox(0, 0o104755) }), null);
  assert.equal(qualifies({ disk: sandbox(1000, 0o104755) })?.restartOnly, true);
  assert.equal(qualifies({ disk: sandbox(0, 0o100755) })?.restartOnly, true);
});

test('a Linux update unpacks the checked .deb beside the install and hands the helper the swap', async () => {
  const { app, dir, exe, root, userData } = linuxInstall();
  const { launch, launched } = launcher();
  const installer = linuxInstaller(app, { platform: 'linux', env: {}, launch, pid: 77 });
  const file = deb(tmp());
  const update = { url: 'https://example.com/MoPilot.deb', sha256: sha(nodeFs.readFileSync(file)), size: nodeFs.statSync(file).size };
  const stage = await installer.prepare(file, '2.0.0', signal(), null, update);
  const base = path.join(root, '.MoPilot-1.0.0-x64-update');
  const [scratch] = nodeFs.readdirSync(base).map((name) => path.join(base, name));
  const staged = path.join(scratch, 'root', 'opt', NAME);
  assert.equal(nodeFs.statSync(path.join(staged, EXE)).isFile(), true);
  assert.equal(nodeFs.statSync(path.join(staged, 'chrome-sandbox')).mode & 0o7777, 0o755);
  assert.equal(nodeFs.existsSync(path.join(scratch, 'data.tar')), false);
  await stage.commit(true);
  assert.deepEqual(launched[0].slice(0, 2), [
    '/bin/sh',
    [path.join(scratch, 'install.sh'), '77', dir, staged, exe, path.join(userData, HEALTH_FILE), '2.0.0', scratch],
  ]);

  const empty = deb(tmp(), { app: false });
  const emptyUpdate = { ...update, sha256: sha(nodeFs.readFileSync(empty)), size: nodeFs.statSync(empty).size };
  await assert.rejects(installer.prepare(empty, '2.0.0', signal(), null, emptyUpdate), new RegExp(`has no ${NAME} app`));
  await assert.rejects(installer.prepare(file, '2.0.0', signal(), null, { url: update.url }), /did not name/);
  const aborted = new AbortController();
  aborted.abort(new Error('retired'));
  await assert.rejects(installer.prepare(file, '2.0.0', aborted.signal, null, update), /retired/);
});

/** Run the real Linux helper against a fake app whose versions say whether they started. */
async function runHelper({ newStarts }: { newStarts: boolean }) {
  const root = tmp();
  const install = path.join(root, 'MoPilot');
  const staged = path.join(root, 'staged');
  const health = path.join(root, HEALTH_FILE);
  const marks = path.join(root, 'marks');
  for (const [folder, body] of [
    [install, `echo old >> '${marks}'`],
    [
      staged,
      newStarts ? `echo new >> '${marks}'; printf '{"version":"2.0.0","state":"started"}' > '${health}'` : `echo new >> '${marks}'; exit 3`,
    ],
  ]) {
    nodeFs.mkdirSync(folder);
    nodeFs.writeFileSync(path.join(folder, 'mopilot'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    nodeFs.writeFileSync(path.join(folder, 'version'), folder === install ? 'old' : 'new');
  }
  const scratch = path.join(root, 'scratch');
  nodeFs.mkdirSync(scratch);
  const script = path.join(scratch, 'install.sh');
  nodeFs.writeFileSync(script, LINUX_HELPER);
  // the app that quits: already gone
  const gone = spawn('/bin/sh', ['-c', 'exit 0']);
  await new Promise((resolve) => gone.on('exit', resolve));
  const helper = spawn('/bin/sh', [script, String(gone.pid), install, staged, path.join(install, 'mopilot'), health, '2.0.0', scratch]);
  const code = await new Promise((resolve) => helper.on('exit', resolve));
  await new Promise((resolve) => setTimeout(resolve, 200));
  return {
    code,
    version: nodeFs.readFileSync(path.join(install, 'version'), 'utf8'),
    health: nodeFs.readFileSync(health, 'utf8').trim(),
    marks: nodeFs.readFileSync(marks, 'utf8').trim().split('\n'),
    leftovers: ['MoPilot.mopilot-previous', 'scratch', 'staged'].filter((name) => nodeFs.existsSync(path.join(root, name))),
  };
}

test('the Linux helper keeps a new version that confirms it started, and restores and starts the previous one otherwise', {
  skip: process.platform === 'win32',
}, async () => {
  assert.deepEqual(await runHelper({ newStarts: true }), {
    code: 0,
    version: 'new',
    health: '{"version":"2.0.0","state":"started"}',
    marks: ['new'],
    leftovers: [],
  });
  assert.deepEqual(await runHelper({ newStarts: false }), {
    code: 1,
    version: 'old',
    health: '{"version":"2.0.0","state":"rolled-back"}',
    marks: ['new', 'old'],
    leftovers: [],
  });
});
