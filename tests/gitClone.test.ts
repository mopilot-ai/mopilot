// Cloning a repository on this Mac (electron/platform/gitClone.cjs, electron/app/ipc/gitClone.cjs): a stand-in git plays the
// answers of a code host, and one clone runs with the real one.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { cloneRepository, stopClone, progressOf } = require('../electron/platform/gitClone.cjs');
const { appLeaves } = require('../electron/platform/winbin.cjs');
const childProcess = require('node:child_process');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-clone-')));
const bin = path.join(root, 'bin');
const said = path.join(root, 'git.log');
const realPath = process.env.PATH!;
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
fs.mkdirSync(bin);
// The last argument is the folder to fill. What each way of signing in answers is in CLONE_HTTPS, CLONE_GH and CLONE_SSH.
fs.writeFileSync(
  path.join(bin, 'git'),
  `#!/bin/sh
for last; do :; done
case "$*" in
  "remote -v"|"config --get-regexp"*) exec "${realGit}" "$@" ;;
  *"auth git-credential"*) way=gh; mode=$CLONE_GH ;;
  *" git@"*) way=ssh; mode=$CLONE_SSH ;;
  *) way=https; mode=$CLONE_HTTPS ;;
esac
printf '%s prompt=%s %s\\n' "$way" "$GIT_TERMINAL_PROMPT" "$*" >> "${said}"
case "$mode" in
  ok) mkdir -p "$last/.git"
      printf 'Cloning into x...\\nremote: Counting objects:  50%% (1/2)\\rremote: Counting objects:  50%% (1/2)\\r' >&2
      printf 'Receiving objects:  45%% (9/20)\\rReceiving objects: 100%% (20/20), done.\\n' >&2 ;;
  asked) echo "fatal: could not read Username for 'https://github.com': terminal prompts disabled" >&2; exit 128 ;;
  key) printf 'git@github.com: Permission denied (publickey).\\r\\nfatal: Could not read from remote repository.\\n\\nPlease make sure you have the correct access rights\\n' >&2; exit 128 ;;
  away) echo "fatal: unable to access 'https://github.com/': Could not resolve host: github.com" >&2; exit 128 ;;
  hostkey) printf 'Host key verification failed.\r\nfatal: Could not read from remote repository.\n' >&2; exit 128 ;;
  blocked) printf 'ssh: connect to host github.com port 22: Operation timed out\r\nfatal: Could not read from remote repository.\n' >&2; exit 128 ;;
  full) echo 'fatal: write error: No space left on device' >&2; exit 128 ;;
  odd) echo 'something else' >&2; exit 1 ;;
  mute) exit 1 ;;
  race) mkdir -p "$last" "$(dirname "$last")/widget" ;;
  locked) mkdir -p "$last"; chmod 555 "$(dirname "$last")" ;;
  hang) mkdir -p "$last"; sleep 60 ;;
  deaf) trap '' TERM; mkdir -p "$last/files"; while :; do sleep 0.05; done ;;
  leaves) mkdir -p "$last/.git"; sleep 60 & ;;
esac
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

let parent = '';
let turn = 0;
function answers(https: string, gh = 'asked', ssh = 'key') {
  parent = path.join(root, `work-${++turn}`);
  fs.mkdirSync(parent);
  fs.rmSync(said, { force: true });
  Object.assign(process.env, { PATH: `${bin}:${realPath}`, CLONE_HTTPS: https, CLONE_GH: gh, CLONE_SSH: ssh });
}
const ways = () =>
  fs
    .readFileSync(said, 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(' ')[0]);
const clone = (source: string, key = 'k', onProgress: (p: any) => void = () => {}) => cloneRepository({ key, source, parent }, onProgress);

afterEach(() => {
  mock.restoreAll();
  process.env.PATH = realPath;
});
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

test('a whole clone stands in its place with nothing beside it, and progress is told once a change', async () => {
  answers('ok');
  const progress: any[] = [];
  assert.deepEqual(await clone('acme/widget', 'k', (p) => progress.push(p)), {
    ok: true,
    path: path.join(parent, 'widget'),
    existed: false,
  });
  assert.deepEqual(fs.readdirSync(parent), ['widget']);
  assert.deepEqual(progress, [
    { phase: 'Counting objects', percent: 50 },
    { phase: 'Receiving objects', percent: 45 },
    { phase: 'Receiving objects', percent: 100 },
  ]);
  const line = fs.readFileSync(said, 'utf8');
  assert.match(line, /^https prompt=0 clone --progress -- https:\/\/github\.com\/acme\/widget .*\/\.widget\.clone-[\w-]+\n$/);
  assert.equal(progressOf('Cloning into x...'), null);
});

test('a private repository opens with gh’s sign-in, which no other helper is told of, then over ssh', async () => {
  answers('asked', 'ok');
  assert.equal((await clone('acme/widget')).ok, true);
  assert.deepEqual(ways(), ['https', 'gh']);
  // the list of helpers is emptied before gh's is put on it
  const key = 'credential.https://github.com.helper=';
  assert.ok(fs.readFileSync(said, 'utf8').includes(`-c ${key} -c ${key}!'${bin}/gh' auth git-credential clone`));

  answers('asked', 'asked', 'ok');
  assert.equal((await clone('acme/widget')).ok, true);
  assert.deepEqual(ways(), ['https', 'gh', 'ssh']);
  assert.match(fs.readFileSync(said, 'utf8'), /ssh prompt=0 clone --progress -- git@github\.com:acme\/widget\.git /);

  // gh knows GitHub only
  answers('asked', 'ok', 'ok');
  assert.equal((await clone('gitlab.com/acme/widget')).ok, true);
  assert.deepEqual(ways(), ['https', 'ssh']);

  // an ssh address on a Mac without a key for it: a public repository needs none, a private one opens with gh
  for (const [https, tried] of [
    ['ok', ['ssh', 'https']],
    ['asked', ['ssh', 'https', 'gh']],
  ] as const) {
    answers(https, 'ok', 'hostkey');
    assert.equal((await clone('git@github.com:acme/widget.git')).ok, true);
    assert.deepEqual(ways(), tried);
  }
});

test('the address as it was typed keeps the word on why, unless another way got in and failed there', async () => {
  const hidden = 'No such repository, or this Mac can’t sign in to it.';
  const cases: [string, string, string, string, string][] = [
    // ssh is blocked here, which says nothing of a private repository
    ['acme/widget', 'asked', 'asked', 'blocked', hidden],
    ['acme/widget', 'asked', 'full', 'ok', 'This Mac is out of disk space.'],
    ['git@github.com:acme/widget.git', 'asked', 'asked', 'hostkey', 'This Mac doesn’t know that host yet. Connect to it once with ssh.'],
    ['git@git.example.com:acme/widget.git', 'ok', 'ok', 'key', hidden],
    ['git@github.com:acme/widget.git', 'ok', 'ok', 'blocked', 'This Mac can’t reach that address.'],
  ];
  for (const [source, https, gh, ssh, error] of cases) {
    answers(https, gh, ssh);
    assert.deepEqual(await clone(source), { ok: false, error }, `${source} ${https} ${gh} ${ssh}`);
    assert.deepEqual(fs.readdirSync(parent), []);
  }
});

test('a clone that no way opens says why, and leaves nothing', async () => {
  const cases: [string, string, string, string[]][] = [
    ['asked', 'acme/widget', 'No such repository, or this Mac can’t sign in to it.', ['https', 'gh', 'ssh']],
    ['asked', 'https://git.example.com/team/widget', 'No such repository, or this Mac can’t sign in to it.', ['https']],
    ['away', 'acme/widget', 'This Mac can’t reach that address.', ['https']],
    ['odd', 'acme/widget', 'something else', ['https']],
    ['mute', 'acme/widget', 'The clone failed.', ['https']],
  ];
  for (const [answer, source, error, tried] of cases) {
    answers(answer);
    assert.deepEqual(await clone(source), { ok: false, error }, answer);
    assert.deepEqual(ways(), tried, answer);
    assert.deepEqual(fs.readdirSync(parent), []);
  }
  answers('ok');
  assert.deepEqual(await clone('not a repository'), { ok: false, error: 'Paste a repository’s https or ssh address.' });
  for (const gone of [path.join(root, 'gone'), 'relative', null])
    assert.deepEqual(await cloneRepository({ key: 'k', source: 'acme/widget', parent: gone }, () => {}), {
      ok: false,
      error: 'That folder is not there any more.',
    });
  assert.equal(fs.existsSync(said), false, 'git never ran');
});

test('a helper git leaves running is ended with it, so the clone is over', { timeout: 20_000 }, async () => {
  answers('leaves');
  assert.equal((await clone('acme/widget')).ok, true);
});

test('without git it says so', async () => {
  answers('ok');
  mock.method(childProcess, 'spawn', () => {
    const child: any = new EventEmitter();
    child.stderr = Object.assign(new EventEmitter(), { setEncoding: () => child.stderr });
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })));
    return child;
  });
  assert.deepEqual(await clone('acme/widget'), { ok: false, error: 'This Mac has no Git. Install it, then try again.' });
});

test('stopped, it ends git and leaves nothing; a second clone under the same key is refused', async () => {
  answers('asked', 'hang', 'ok');
  const running = clone('acme/widget');
  await waitFor(() => fs.existsSync(said) && ways().includes('gh') && fs.readdirSync(parent).length === 1, 'the clone to be under way');
  assert.deepEqual(await clone('acme/widget'), { ok: false, error: 'That clone is already running.' });
  assert.equal(stopClone('k'), true);
  assert.deepEqual(await running, { ok: false, error: '', stopped: true });
  assert.deepEqual(ways(), ['https', 'gh'], 'a stopped clone tries no other way');
  assert.deepEqual(fs.readdirSync(parent), []);
  assert.equal(stopClone('k'), false);
});

test('the app leaving ends a git that will not stop, and takes what it wrote with it', async () => {
  answers('deaf');
  const running = clone('acme/widget');
  await waitFor(() => fs.readdirSync(parent).length === 1, 'the clone to be under way');
  try {
    appLeaves();
    assert.deepEqual(fs.readdirSync(parent), [], 'gone before the app is');
    assert.deepEqual(await running, { ok: false, error: '', stopped: true });
    // one asked for while the app leaves starts nothing: a git told to stop may not listen
    assert.deepEqual(await clone('acme/widget'), { ok: false, error: '', stopped: true });
    assert.deepEqual([fs.readdirSync(parent), ways()], [[], ['https']], 'no second git was started');
  } finally {
    appLeaves(false);
  }
});

test('a checkout of the same repository is the answer, and any other folder of that name is left alone', async () => {
  answers('ok');
  const target = path.join(parent, 'widget');
  const other = { ok: false, error: 'Another “widget” is already in that folder.' };
  fs.mkdirSync(target);
  assert.deepEqual(await clone('acme/widget'), other);
  execFileSync(realGit, ['init', '-q', target]);
  assert.deepEqual(await clone('acme/widget'), other, 'a repository with no origin');
  execFileSync(realGit, ['-C', target, 'remote', 'add', 'origin', 'git@github.com:acme/widget.git']);
  const found = clone('acme/widget');
  // nothing runs that a stop could end
  assert.equal(stopClone('k'), true);
  assert.deepEqual(await found, { ok: true, path: target, existed: true });
  assert.deepEqual(await clone('other/widget'), other);
  // code hosts read a name in any case, and on a Mac's disk both are one folder
  assert.equal((await clone('Acme/widget')).ok, true);
  // git may read the address as another one (url.<base>.insteadOf): what was written down counts, and so does what git reads
  const set = (...args: string[]) => execFileSync(realGit, ['-C', target, 'config', ...args]);
  set('url.https://mirror.test/.insteadOf', 'git@github.com:');
  assert.deepEqual(await clone('acme/widget'), { ok: true, path: target, existed: true });
  set('remote.origin.url', 'gh:acme/widget');
  assert.deepEqual(await clone('acme/widget'), other);
  set('url.https://github.com/.insteadOf', 'gh:');
  assert.deepEqual(await clone('acme/widget'), { ok: true, path: target, existed: true });
  // a user's git may call the remote of a clone something else (clone.defaultRemoteName); with an origin, only that one counts
  execFileSync(realGit, ['-C', target, 'remote', 'rename', 'origin', 'upstream'], { stdio: 'pipe' });
  assert.deepEqual(await clone('acme/widget'), { ok: true, path: target, existed: true });
  execFileSync(realGit, ['-C', target, 'remote', 'add', 'origin', 'https://github.com/me/widget']);
  assert.deepEqual(await clone('acme/widget'), other, 'a fork whose upstream it is');
  assert.equal(fs.existsSync(said), false, 'git clone never ran');

  answers('race');
  assert.deepEqual(await clone('acme/widget'), other, 'made by someone else meanwhile');
  assert.deepEqual(fs.readdirSync(parent), ['widget']);
});

test('a folder it may not write to is said in plain words', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root writes anywhere');
  answers('locked');
  try {
    assert.deepEqual(await clone('acme/widget'), { ok: false, error: 'Permission denied.' });
  } finally {
    fs.chmodSync(parent, 0o755);
  }
});

test('the real git clones through the window’s channel, which hears the progress, and a closed window stops it', async () => {
  answers('ok');
  process.env.PATH = realPath;
  const bare = path.join(root, 'bare.git');
  const config = path.join(root, 'gitconfig');
  const git = (...args: string[]) => execFileSync(realGit, args, { stdio: 'pipe' });
  git('init', '-q', '--bare', bare);
  git('init', '-q', path.join(root, 'seed'));
  git('-C', path.join(root, 'seed'), '-c', 'user.name=a', '-c', 'user.email=a@b.c', 'commit', '-q', '--allow-empty', '-m', 'first');
  git('-C', path.join(root, 'seed'), 'push', '-q', bare, 'HEAD:refs/heads/main');
  fs.writeFileSync(config, `[url "file://${bare}"]\n\tinsteadOf = https://github.com/acme/widget\n`);
  process.env.GIT_CONFIG_GLOBAL = config;
  const handlers = new Map<string, (...a: any[]) => any>();
  require('../electron/app/ipc/gitClone.cjs').register({ handle: (name: string, fn: any) => handlers.set(name, fn) });
  const sent: any[] = [];
  let destroyed = false;
  const sender: any = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    send: (...a: any[]) => sent.push(a),
  });
  try {
    const made = await handlers.get('git:clone')!({ sender }, 'w1', 'https://github.com/acme/widget', parent);
    assert.deepEqual(made, { ok: true, path: path.join(parent, 'widget'), existed: false });
    assert.ok(fs.existsSync(path.join(parent, 'widget', '.git')));
    assert.equal(sender.listenerCount('destroyed'), 0);
  } finally {
    delete process.env.GIT_CONFIG_GLOBAL;
  }
  answers('ok');
  await handlers.get('git:clone')!({ sender }, 'w2', 'acme/widget', parent);
  assert.deepEqual(sent.at(-1), ['git:cloneProgress', { key: 'w2', phase: 'Receiving objects', percent: 100 }]);
  // a window that closed hears nothing more
  answers('ok');
  destroyed = true;
  sent.length = 0;
  await handlers.get('git:clone')!({ sender }, 'w3', 'acme/widget', parent);
  assert.deepEqual(sent, []);
  answers('hang');
  const left = handlers.get('git:clone')!({ sender }, 'w4', 'acme/widget', parent);
  await waitFor(() => fs.readdirSync(parent).length === 1, 'the clone to be under way');
  sender.emit('destroyed');
  assert.deepEqual(await left, { ok: false, error: '', stopped: true });
  assert.equal(await handlers.get('git:cloneStop')!({ sender }, 'w4'), false);
});
