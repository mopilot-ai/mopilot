// The user's sealed choice to install the command (electron/cli/choice.cjs), the folders an earlier run left (electron/cli/stale.cjs),
// the pull request check (electron/cli/prRepo.cjs) and how the question names programs (electron/cli/peerText.cjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cliChoice, forgetEndpoint } = require('../electron/cli/choice.cjs');
const { sweepStaleSockets, pidAlive, ownUid } = require('../electron/cli/stale.cjs');
const { prRepoRefusal, remoteKey, remoteKeys } = require('../electron/cli/prRepo.cjs');
const { nameProcess, describePeer, folderOf, shown, MAX_PATH } = require('../electron/cli/peerText.cjs');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-choice-'));
  roots.push(r);
  return r;
};

/** A keychain that seals by reversing the text, and says whether it is "available". */
const keychain = (available = true): any => ({
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t: string) => Buffer.from([...t].reverse().join('')),
  decryptString: (b: Buffer) => [...b.toString()].reverse().join(''),
});

test('the choice exists only after Install, sealed, and Remove takes it away; nobody who never installed touches the keychain', () => {
  const dir = tmp();
  let touched = 0;
  const safe = keychain();
  const counting = { ...safe, decryptString: (b: Buffer) => (touched++, safe.decryptString(b)) };
  const choice = cliChoice({ userData: dir, safeStorage: counting });
  assert.equal(choice.installed(), false);
  assert.equal(touched, 0, 'no file, no keychain');
  assert.equal(choice.sealable(), true);
  choice.set();
  assert.equal(choice.installed(), true);
  assert.equal(fs.statSync(choice.file).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(choice.file, 'utf8'), /"installed"/);
  choice.clear();
  assert.equal(choice.installed(), false);
  choice.clear();
});

test('a choice an agent wrote itself is not believed: plain text, another key, junk and a failed read are all "not installed"', () => {
  const dir = tmp();
  const choice = cliChoice({ userData: dir, safeStorage: keychain() });
  fs.writeFileSync(choice.file, '{"installed":true}\n');
  assert.equal(choice.installed(), false);
  fs.writeFileSync(choice.file, JSON.stringify({ v: 1, enc: 'plain', data: Buffer.from('installed').toString('base64') }));
  assert.equal(choice.installed(), false, 'a plain envelope');
  fs.writeFileSync(choice.file, JSON.stringify({ v: 1, enc: 'safe', data: Buffer.from('nope').toString('base64') }));
  assert.equal(choice.installed(), false, 'sealed with something else');
  fs.writeFileSync(choice.file, 'not json');
  assert.equal(choice.installed(), false);
  // a file that can't be read at all
  fs.rmSync(choice.file);
  fs.mkdirSync(choice.file);
  assert.equal(choice.installed(), false);
  fs.rmSync(choice.file, { recursive: true });
  // no real keychain: nothing can be sealed, and nothing is installed
  const none = cliChoice({ userData: dir, safeStorage: keychain(false) });
  assert.equal(none.sealable(), false);
  assert.throws(() => none.set(), /keychain/);
  assert.equal(none.installed(), false);
  assert.equal(cliChoice({ userData: dir }).sealable(), false);
});

test('forgetEndpoint takes the token and the endpoint file away and keeps the audit log', () => {
  const dir = tmp();
  for (const f of ['token', 'endpoint.json', 'audit.jsonl']) fs.writeFileSync(path.join(dir, f), 'x');
  forgetEndpoint(dir);
  assert.deepEqual(fs.readdirSync(dir), ['audit.jsonl']);
  forgetEndpoint(dir);
  // a file that can't be removed is noted, not thrown
  forgetEndpoint(dir, {
    rmSync: () => {
      throw new Error('busy');
    },
  } as any);
});

test('the sweep removes only mpcli folders of this user whose owner process is gone', async () => {
  const tmpdir = tmp();
  const make = (name: string, owner?: string) => {
    const d = path.join(tmpdir, name);
    fs.mkdirSync(d);
    if (owner !== undefined) fs.writeFileSync(path.join(d, 'owner'), owner);
    return d;
  };
  const gone = make('mpcli-aaaaaa', '99999\n');
  const alive = make('mpcli-bbbbbb', '4242\n');
  const mine = make('mpcli-cccccc', `${process.pid}\n`);
  const noOwnerDead = make('mpcli-dddddd');
  const noOwnerLive = make('mpcli-eeeeee');
  const other = make('not-mpcli-ffffff', '99999');
  const longName = make('mpcli-gggggggg', '99999');
  const link = path.join(tmpdir, 'mpcli-hhhhhh');
  fs.symlinkSync(other, link);
  const file = path.join(tmpdir, 'mpcli-iiiiii');
  fs.writeFileSync(file, 'x');
  const garbage = make('mpcli-jjjjjj', 'garbage');
  const removed = await sweepStaleSockets({
    tmpdir,
    now: () => Date.now() + 120_000,
    alive: (pid: number) => pid === 4242,
    listens: async (f: string) => f.includes('mpcli-eeeeee'),
  });
  assert.deepEqual(removed.sort(), [gone, noOwnerDead, garbage].sort());
  for (const kept of [alive, mine, noOwnerLive, other, longName, file]) assert.ok(fs.existsSync(kept), kept);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  // another user's folder is left alone
  const theirs = make('mpcli-kkkkkk', '99999');
  assert.deepEqual(await sweepStaleSockets({ tmpdir, uid: 1, alive: () => false }), []);
  assert.ok(fs.existsSync(theirs));
  // an unreadable temporary folder is noted, and an owner file that can't be read ends that folder's turn only
  assert.deepEqual(await sweepStaleSockets({ tmpdir: path.join(tmpdir, 'nope') }), []);
  const alone = tmp();
  fs.mkdirSync(path.join(alone, 'mpcli-llllll', 'owner'), { recursive: true });
  assert.deepEqual(await sweepStaleSockets({ tmpdir: alone, uid: null, alive: () => false, listens: async () => true }), []);
  assert.equal(pidAlive(process.pid), true);
  assert.equal(pidAlive(2 ** 22 + 12345), false);
});

test('a folder with no owner file that is younger than a minute is another MoPilot making it, and is left alone', async () => {
  const tmpdir = tmp();
  const fresh = path.join(tmpdir, 'mpcli-oooooo');
  fs.mkdirSync(fresh);
  assert.deepEqual(await sweepStaleSockets({ tmpdir, listens: async () => false }), []);
  assert.ok(fs.existsSync(fresh));
  // one with an owner that is gone is removed at any age
  fs.writeFileSync(path.join(fresh, 'owner'), '99999\n');
  assert.deepEqual(await sweepStaleSockets({ tmpdir, alive: () => false }), [fresh]);
});

test('the sweep asks a folder with no owner file whether anything listens on its socket', async () => {
  const net = await import('node:net');
  const tmpdir = tmp();
  const quiet = path.join(tmpdir, 'mpcli-mmmmmm');
  fs.mkdirSync(quiet);
  const busy = path.join(tmpdir, 'mpcli-nnnnnn');
  fs.mkdirSync(busy);
  const server = net.createServer().unref();
  await new Promise((r) => server.listen(path.join(busy, 's.sock'), () => r(undefined)));
  try {
    // nothing listens where there is no socket; something does where a server runs
    assert.deepEqual(await sweepStaleSockets({ tmpdir, now: () => Date.now() + 120_000 }), [quiet]);
    assert.ok(fs.existsSync(busy));
  } finally {
    server.close();
  }
});

test('a pull request is bound only inside the repository of the chat’s folder', async () => {
  assert.equal(remoteKey('git@github.com:Org/Repo.git'), 'github.com/org/repo');
  assert.equal(remoteKey('https://github.com/org/repo.git/'), 'github.com/org/repo');
  assert.equal(remoteKey('ssh://git@gitlab.example.com/a/b/c.git'), 'gitlab.example.com/a/b/c');
  assert.equal(remoteKey('???'), null);
  assert.deepEqual(remoteKeys('origin\tgit@github.com:org/repo.git (fetch)\norigin\tgit@github.com:org/repo.git (push)\n\n'), [
    'github.com/org/repo',
    'github.com/org/repo',
  ]);
  const remotes = (out: string) => async () => out;
  const origin = 'origin\thttps://github.com/org/repo.git (fetch)\n';
  const check = (url: string, o: any = {}) => prRepoRefusal({ url, folder: '/p', remotes: remotes(origin), ...o });
  assert.equal(await check('https://github.com/org/repo/pull/3'), null);
  assert.match(
    String(await check('https://github.com/ORG/other/pull/3')),
    /isn't in one of this folder's git remotes\. Bind it in the app/,
  );
  assert.match(String(await check('https://gitlab.com/org/repo/-/merge_requests/3')), /isn't in one of this folder's git remotes/);
  assert.match(String(await check('https://example.com/x')), /not a pull request link/);
  assert.match(String(await check('https://github.com/org/repo/pull/3', { folder: null })), /no folder/);
  assert.match(
    String(
      await check('https://github.com/org/repo/pull/3', {
        remotes: async () => {
          throw new Error('not a repo');
        },
      }),
    ),
    /couldn't read/,
  );
  const azure = 'origin\thttps://org@dev.azure.com/org/proj/_git/repo (fetch)\n';
  assert.equal(await check('https://dev.azure.com/org/proj/_git/repo/pullrequest/4', { remotes: remotes(azure) }), null);
  assert.match(String(await check('https://dev.azure.com/org/proj/_git/zzz/pullrequest/4', { remotes: remotes(azure) })), /isn't in/);
  // whole segments, not substrings: repo "api" is not "api-secrets"
  const secrets = 'origin\thttps://org@dev.azure.com/org/proj/_git/api-secrets (fetch)\n';
  assert.match(String(await check('https://dev.azure.com/org/proj/_git/api/pullrequest/4', { remotes: remotes(secrets) })), /isn't in/);
  const ssh = 'origin\tgit@ssh.dev.azure.com:v3/org/proj/api (fetch)\n';
  assert.equal(await check('https://dev.azure.com/org/proj/_git/api/pullrequest/4', { remotes: remotes(ssh) }), null);
});

test('the question names each program by its file, in full where the name alone could mislead', async () => {
  const writable = (dir: string) => !dir.startsWith('/Applications/') && !dir.startsWith('/opt/') && !dir.startsWith('/usr/local/');
  assert.equal(nameProcess(5, null), 'process 5');
  assert.equal(nameProcess(5, '/bin/zsh', writable), 'zsh (5)');
  assert.equal(nameProcess(5, '/usr/bin/login', writable), 'login (5)');
  assert.equal(
    nameProcess(5, '/opt/homebrew/bin/node', () => true),
    '/opt/homebrew/bin/node (5)',
    'Homebrew’s own prefix is the exception',
  );
  assert.equal(
    nameProcess(5, '/Applications/Terminal.app/Contents/MacOS/Terminal', writable),
    '/Applications/Terminal.app/Contents/MacOS/Terminal (5)',
  );
  assert.equal(nameProcess(5, '/tmp/x/zsh', writable), '/tmp/x/zsh (5, in a folder you can write to)');
  // /usr/local and ~/Applications are not system folders: a program there that the user can write is marked
  assert.equal(
    nameProcess(5, '/usr/local/bin/x', () => true),
    '/usr/local/bin/x (5, in a folder you can write to)',
  );
  assert.equal(
    nameProcess(5, '/Users/me/Applications/A.app/a', () => true),
    '/Users/me/Applications/A.app/a (5, in a folder you can write to)',
  );
  assert.equal(
    nameProcess(5, '/foo', () => false),
    '/foo (5)',
  );
  const files: Record<number, string> = { 1: '/bin/zsh', 2: '/tmp/Terminal' };
  const text = await describePeer(
    [1, 2, 3, 4, 5, 6],
    async (pid: number) => {
      if (pid === 3) throw new Error('gone');
      return files[pid] ?? null;
    },
    writable,
  );
  assert.equal(text, 'zsh (1) ← /tmp/Terminal (2, in a folder you can write to) ← process 3 ← process 4 ← process 5');
  assert.equal(await describePeer([], async () => null), 'a process MoPilot can’t name');
});

test('a path can neither fake a line nor push the rest of the question away', () => {
  const evil = '/tmp/a\nIn: /Users/me/project\u202e/zsh';
  const named = nameProcess(5, evil, () => true);
  assert.doesNotMatch(named, /[\n\u202e]/);
  const long = `/tmp/${'x'.repeat(300)}/end`;
  const cut = nameProcess(5, long, () => false);
  assert.ok(cut.length < MAX_PATH + 12, cut);
  assert.match(cut, /…/);
  assert.match(cut, /\/end \(5\)$/);
  assert.equal(shown('short'), 'short');
  // the real check says no for a folder it can't write, yes where it can't tell, and a fresh folder is writable
  assert.equal(nameProcess(5, '/etc/passwd-x'), '/etc/passwd-x (5)');
  assert.match(nameProcess(5, path.join(tmp(), 'prog')), /in a folder you can write to/);
  assert.match(nameProcess(5, '/definitely/not/there/prog'), /in a folder you can write to/);
  assert.match(nameProcess(5, 'relative'), /in a folder you can write to|\(5\)/);
});

test('the folder a command runs in is read by the system, and nothing is guessed', async () => {
  const run = async (file: string, args: string[]) => {
    assert.equal(file, '/usr/sbin/lsof');
    assert.deepEqual(args, ['-a', '-p', '42', '-d', 'cwd', '-Fn']);
    return 'p42\nfcwd\nn/Users/me/project\n';
  };
  assert.equal(await folderOf(42, { platform: 'darwin', run }), '/Users/me/project');
  assert.equal(await folderOf(42, { platform: 'darwin', run: async () => 'p42\n' }), null);
  assert.equal(await folderOf(42, { platform: 'linux', readlink: (p: string) => (p === '/proc/42/cwd' ? '/home/me' : '') }), '/home/me');
  assert.equal(
    await folderOf(42, {
      platform: 'linux',
      readlink: () => {
        throw new Error('EACCES');
      },
    }),
    null,
  );
  assert.equal(await folderOf(42, { platform: 'win32' }), null);
  assert.equal(await folderOf(42, { platform: 'linux', readlink: () => '/a\u202eb' }), '/a b');
  assert.ok(((await folderOf(42, { platform: 'linux', readlink: () => `/${'y'.repeat(200)}` })) ?? '').length <= MAX_PATH);
  assert.equal(await folderOf(1), null);
  assert.equal(await folderOf(NaN), null);
});

test('the user id is read where the system has one, and there is none where it has not', () => {
  assert.equal(ownUid({ getuid: () => 501 }), 501);
  assert.equal(ownUid({}), null);
  assert.equal(typeof ownUid(), 'number');
});

test('a folder name that is nothing but hidden characters is no folder, and the default readers fail quietly', async () => {
  assert.equal(await folderOf(42, { platform: 'linux', readlink: () => '\u202e\u200b' }), null);
  // the real readers: no /proc on this system, or a process of ours
  assert.equal(typeof ((await folderOf(process.pid, { platform: 'linux' })) ?? ''), 'string');
  assert.equal(typeof ((await folderOf(process.pid, { platform: 'darwin' })) ?? ''), 'string');
});

test('the system is asked for a folder with a time limit, and a tool that fails is no folder', async (t) => {
  let fails: Error | null = null;
  t.mock.method(
    require('node:child_process'),
    'execFile',
    (file: string, _args: string[], o: any, done: (e: Error | null, out: string) => void) => {
      assert.equal(file, '/usr/sbin/lsof');
      assert.equal(o.timeout, 2000);
      done(fails, 'p42\nfcwd\nn/Users/me/project\n');
    },
  );
  assert.equal(await folderOf(42, { platform: 'darwin' }), '/Users/me/project');
  fails = new Error('no such tool');
  assert.equal(await folderOf(42, { platform: 'darwin' }), null);
});
