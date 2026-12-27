// The Changes pane's history reads (shared/gitHistory.mjs) on a real repository, on this Mac's source, on the Host (host/src/hostRead.mjs history) and through the app's folders service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COMMIT_PAGE, MAX_REFS, commitTarget, compareTarget, listCommits, listRefs, validRef, validSha } from '../shared/gitHistory.mjs';
// @ts-ignore: plain ESM without declarations
import { createHostFs } from '../host/src/hostFs.mjs';
// @ts-ignore: plain ESM without declarations
import { createHostRead } from '../host/src/hostRead.mjs';
// @ts-ignore: plain ESM without declarations
import handlers from '../host/src/methods/gitHistory.mjs';
// @ts-ignore: plain ESM without declarations
import { runGit } from '../host/src/hostGit.mjs';
import { PARSERS } from '../shared/host/schema.mjs';
import { commit, git, historyRepo, runnerOf } from './support/history-repo.ts';

const { historyCalls } = createRequire(import.meta.url)('../electron/host/folderHistory.cjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-history-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const root = path.join(base, 'root');
const dir = path.join(root, 'repo');
const ids = historyRepo(dir);
const run = runnerOf(dir);

test('the branch’s own commits come first, older ones on the next page, and a search finds by subject or id', async () => {
  const own = await listCommits(run);
  assert.deepEqual(
    own.commits.map((c) => [c.subject, c.own, c.merge]),
    [
      ['merge side', true, true],
      ['side work', true, false],
      ['add a line', true, false],
    ].sort((a, b) => own.commits.findIndex((c) => c.subject === a[0]) - own.commits.findIndex((c) => c.subject === b[0])),
  );
  assert.equal(own.more, true);
  const older = await listCommits(run, { skip: own.commits.length });
  assert.deepEqual(
    older.commits.map((c) => [c.subject, c.own]),
    [
      ['second on main', false],
      ['first commit', false],
    ],
  );
  assert.equal(older.more, false);
  assert.deepEqual(
    (await listCommits(run, { query: ' SECOND ' })).commits.map((c) => c.sha),
    [ids.second],
  );
  assert.deepEqual(
    (await listCommits(run, { query: ids.first.slice(0, 8) })).commits.map((c) => c.sha),
    [ids.first],
  );
  assert.deepEqual((await listCommits(run, { query: 'abcdef01' })).commits, []);
  // the body is not the subject
  assert.deepEqual((await listCommits(run, { query: 'with a body' })).commits, []);
});

test('on the base branch the whole history is one list, a page at a time; an empty repository has none', async () => {
  const one = path.join(base, 'long');
  fs.mkdirSync(one);
  git(one, 'init', '-q');
  assert.deepEqual(await listCommits(runnerOf(one)), { commits: [], more: false });
  for (let i = 0; i <= COMMIT_PAGE; i++) git(one, 'commit', '-q', '--allow-empty', '-m', `c${i}`);
  const page = await listCommits(runnerOf(one));
  assert.equal(page.commits.length, COMMIT_PAGE);
  assert.equal(page.more, true);
  const rest = await listCommits(runnerOf(one), { skip: COMMIT_PAGE });
  assert.deepEqual([rest.commits.map((c) => c.subject), rest.more], [['c0'], false]);
});

test('a commit is measured from its first parent, the first one from the empty tree; an unknown one is none', async () => {
  const merge = (await commitTarget(run, ids.merge))!;
  assert.equal(merge.from, ids.own);
  assert.equal(merge.info.merge, true);
  const own = (await commitTarget(run, ids.own.slice(0, 10)))!;
  assert.deepEqual([own.info.subject, own.info.body, own.info.author, own.info.merge], ['add a line', 'with a body', 't', false]);
  const first = (await commitTarget(run, ids.first))!;
  assert.match((await run(['diff', first.from, ids.first])).stdout, /a\.txt/);
  assert.equal(await commitTarget(run, 'f'.repeat(40)), null);
  assert.equal(await commitTarget(run, '--all'), null);
});

test('branches are listed without the checked-out one, and a comparison starts where this branch left it', async () => {
  git(dir, 'update-ref', 'refs/remotes/origin/main', ids.second);
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const { refs } = await listRefs(run);
  assert.deepEqual(refs.map((r) => [r.name, r.remote]).sort(), [
    ['main', false],
    ['origin/main', true],
    ['side', false],
  ]);
  assert.deepEqual(await compareTarget(run, 'refs/heads/main'), { from: ids.second });
  assert.deepEqual(await compareTarget(run, 'refs/heads/nothing'), { gone: true });
  assert.deepEqual(await compareTarget(run, '--all'), { gone: true });
  git(dir, 'checkout', '-q', '--orphan', 'alone');
  git(dir, 'commit', '-qm', 'alone', '--allow-empty');
  assert.deepEqual(await compareTarget(run, 'refs/heads/main'), { unrelated: true });
  git(dir, 'checkout', '-qf', 'feature');
  git(dir, 'branch', '-qD', 'alone');
});

test('a repository with no base branch lists its whole history, and the branch list stops at its bound', async () => {
  const trunk = path.join(base, 'trunk');
  fs.mkdirSync(trunk);
  git(trunk, '-c', 'init.defaultBranch=trunk', 'init', '-q', '-b', 'trunk');
  git(trunk, 'commit', '-q', '--allow-empty', '-m', 'only');
  assert.deepEqual(
    (await listCommits(runnerOf(trunk))).commits.map((c) => [c.subject, c.own]),
    [['only', false]],
  );
  const many = Array.from({ length: MAX_REFS + 5 }, (_, i) => `refs/heads/b${i}\0`).join('\n');
  const listed = await listRefs(async (args) => ({ ok: true, stdout: args[0] === 'for-each-ref' ? many : '' }));
  assert.equal(listed.refs.length, MAX_REFS);
});

test('on the Host a patch git cannot give is unreadable, and a long one is cut at a whole line', async () => {
  let answer: { ok: boolean; cut?: boolean; stdout: string } = { ok: false, stdout: '' };
  const host: any = createHostRead({
    hostFs: createHostFs({ roots: [root] }),
    run: async (args: string[], o: any) => (args.includes('diff') ? { ...answer, stderr: '', signal: null } : runGit(args, o)),
  });
  const shown = () => host.history({ path: dir, op: 'commit', sha: ids.own });
  assert.equal((await shown()).unreadable, true);
  answer = { ok: false, cut: true, stdout: 'whole line\nhalf a li' };
  assert.deepEqual([(await shown()).patch, (await shown()).truncated], ['whole line\n', true]);
});

test('a failed read says git’s own words, and the checks of ids and refs refuse options and ranges', async () => {
  const failing = async (args: string[]) => ({
    ok: args[0] === 'rev-parse',
    stdout: '',
    stderr: args[0] === 'log' ? '' : 'fatal: broken\n',
  });
  await assert.rejects(listRefs(failing), /fatal: broken/);
  await assert.rejects(listCommits(failing, { query: 'x' }), /Could not read the repository/);
  assert.equal(validSha('abc'), false);
  assert.equal(validSha(1), false);
  assert.equal(validRef('refs/heads/a..b'), false);
  assert.equal(validRef('main'), false);
  assert.equal(validRef(`refs/heads/${'a'.repeat(1100)}`), false);
});

test('the Host answers each read inside its roots, and the app checks what it sent', async () => {
  const host: any = createHostRead({ hostFs: createHostFs({ roots: [root] }) });
  const ask = (q: any) => host.history(PARSERS['host.gitHistory']({ path: dir, ...q }));
  assert.equal((await ask({ op: 'commits' })).commits[0].sha, ids.merge);
  assert.ok((await ask({ op: 'refs' })).refs.length >= 2);
  const shown = await ask({ op: 'commit', sha: ids.merge });
  assert.equal(shown.info.merge, true);
  assert.match(shown.patch, /side\.txt/);
  assert.doesNotMatch(shown.patch, /loose\.txt/);
  assert.equal((await ask({ op: 'commit', sha: 'f'.repeat(40) })).missing, true);
  const compared = await ask({ op: 'compare', ref: 'refs/heads/main' });
  assert.match(compared.patch, /side\.txt/);
  assert.match(compared.patch, /loose\.txt/);
  assert.equal((await ask({ op: 'compare', ref: 'refs/heads/nothing' })).gone, true);
  git(dir, 'checkout', '-q', '--orphan', 'alone2');
  git(dir, 'commit', '-qm', 'alone', '--allow-empty');
  assert.equal((await ask({ op: 'compare', ref: 'refs/heads/main' })).unreadable, true);
  git(dir, 'checkout', '-qf', 'feature');
  git(dir, 'branch', '-qD', 'alone2');
  const plain = path.join(root, 'plain');
  fs.mkdirSync(plain);
  assert.deepEqual(await host.history({ path: plain, op: 'refs' }), { isRepo: false });
  assert.equal(
    (await handlers({ hostFs: createHostFs({ roots: [root] }) }).handlers['host.gitHistory']({ path: dir, op: 'refs' })).isRepo,
    true,
  );
  assert.throws(() => handlers({}).handlers['host.gitHistory']({}), /cannot read/);

  // through the folders service: a well-formed answer passes, anything else is unreadable
  let reply: unknown;
  const calls = historyCalls({
    withSession: (_id: string, work: (s: unknown) => unknown) => work({}),
    callRead: async () => reply,
    parseParams: (_method: string, q: unknown) => q,
    unreadable: (what: string) => new Error(`unreadable ${what}`),
  });
  const read = async (op: string, value: unknown) => ((reply = value), calls.history('box', { path: '/x', op }));
  for (const [op, q] of [
    ['commits', { op: 'commits' }],
    ['refs', { op: 'refs' }],
    ['commit', { op: 'commit', sha: ids.merge }],
    ['compare', { op: 'compare', ref: 'refs/heads/nothing' }],
  ] as const) {
    const real = await ask(q);
    assert.deepEqual(await read(op, real), real, op);
    await assert.rejects(read(op, { isRepo: true, commits: [{}], refs: [{}], patch: 1 }), /unreadable/, op);
  }
  assert.deepEqual(await read('refs', { isRepo: false }), { isRepo: false });
  await assert.rejects(read('refs', null), /unreadable/);
  await assert.rejects(read('commit', { isRepo: true, patch: '', info: {} }), /unreadable/);
});

test('the wire takes only the four reads with well-formed arguments', () => {
  const parse = PARSERS['host.gitHistory'];
  const p = '/r';
  assert.deepEqual(parse({ path: p, op: 'commits' }), { path: p, op: 'commits', skip: 0, query: '' });
  for (const bad of [
    { op: 'x' },
    { op: 'commit', sha: '-p' },
    { op: 'compare', ref: 'main' },
    { op: 'commits', skip: -1 },
    { op: 'commits', skip: 2_000_000 },
    { op: 'commits', query: 5 },
    { op: 'commits', query: 'a'.repeat(201) },
    { op: 'commits', query: 'a\0' },
  ])
    assert.throws(() => parse({ path: p, ...bad }), Error, JSON.stringify(bad));
});

test('a folder below the repository’s top reads only its own files of a commit', async () => {
  const sha = commit(dir, 'sub/in.txt', 'x\n', 'inside a folder');
  const host: any = createHostRead({ hostFs: createHostFs({ roots: [path.join(dir, 'sub')] }) });
  const shown = await host.history({ path: path.join(dir, 'sub'), op: 'commit', sha });
  assert.match(shown.patch, /a\/in\.txt/);
  git(dir, 'reset', '-q', '--hard', ids.merge);
});

test('a repository set to show signatures still gives whole commit ids', async () => {
  const dir = path.join(base, 'signed');
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(base, 'signing-key');
  assert.equal(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]).status, 0);
  git(dir, 'init', '-q');
  for (const [name, value] of [
    ['gpg.format', 'ssh'],
    ['user.signingkey', key],
    ['commit.gpgsign', 'true'],
    ['log.showSignature', 'true'],
  ])
    git(dir, 'config', name, value);
  const sha = commit(dir, 'a.txt', '1\n', 'signed work');
  const run = runnerOf(dir);
  assert.match((await run(['log', '--format=%H'])).stdout, /signature/i, 'git does print it');
  const { commits } = await listCommits(run);
  assert.deepEqual(
    commits.map((c) => c.sha),
    [sha],
  );
  for (const query of ['signed', sha.slice(0, 8)]) assert.equal((await listCommits(run, { query })).commits[0].sha, sha);
  assert.equal((await commitTarget(run, sha))!.info.sha, sha);
});

test('a subject is found behind thousands of commits that only say the word in their body', async () => {
  const dir = path.join(base, 'bodies');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  const said = (message: string, i: number) =>
    `commit refs/heads/main\ncommitter t <a@b.c> ${1_700_000_000 + i} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n`;
  const stream = [said('fix(needle): the old one', 0), ...Array.from({ length: 2100 }, (_, i) => said('work\n\nneedle', i + 1))].join('');
  assert.equal(spawnSync('git', ['fast-import', '--quiet'], { cwd: dir, input: stream }).status, 0);
  const { commits } = await listCommits(runnerOf(dir), { query: 'needle' });
  assert.deepEqual(
    commits.map((c) => c.subject),
    ['fix(needle): the old one'],
  );
});
