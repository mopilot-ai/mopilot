// Code-host provider selection (electron/platform/codeHost): discovery by folder, the provider a remote or link picks, and the named unsupported state every caller gets for a recognized host MoPilot cannot work with yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const codeHost = require('../electron/platform/codeHost/index.cjs');
const { findStartSource } = require('../electron/platform/startSource.cjs');
const { registerPrSource } = require('../electron/app/ipc/prSource.cjs');
const { PrMonitor } = require('../electron/session/prMonitor.cjs');
const { OPERATIONS, listProviders, remoteHost, providerOfRemote, providerOfFolder, providerOfUrl, unsupportedUrl, unsupportedHost } =
  codeHost;

/** A fake git and gh: origin is `origin` (null: no origin), and every call is recorded. */
const folder = (origin: string | null) => {
  const calls: [string, string[]][] = [];
  const run = async (cmd: string, args: string[], opts: { cwd: string; timeout: number }) => {
    calls.push([cmd, args]);
    assert.ok(opts.timeout > 0);
    if (cmd === 'git' && args.join(' ') === 'remote get-url origin')
      return origin === null ? { ok: false, stdout: '', stderr: 'No such remote' } : { ok: true, stdout: `${origin}\n`, stderr: '' };
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };
  return { run, calls, gh: () => calls.filter(([c]) => c === 'gh') };
};

test('the providers folder holds GitHub as the one full fallback provider and detection-only hosts', () => {
  const all = listProviders();
  assert.deepEqual(
    all.map((p: any) => [p.id, p.supported, p.fallback === true]),
    [
      ['azureDevOps', true, false],
      ['bitbucket', true, false],
      ['bitbucketDataCenter', false, false],
      ['gitea', true, false],
      ['github', true, true],
      ['gitlab', true, false],
    ],
  );
  for (const id of ['azureDevOps', 'bitbucket', 'gitea', 'github', 'gitlab']) {
    const full = all.find((p: any) => p.id === id);
    for (const op of OPERATIONS) assert.equal(typeof full[op], 'function', `${id} ${op}`);
  }
});

test('a provider file that breaks the interface is refused by name at discovery', (t) => {
  // real path: require.cache keys are resolved, and macOS's tmpdir is a symlink
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-host-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const full = Object.fromEntries(OPERATIONS.map((op: string) => [op, `() => null`]));
  const body = (o: Record<string, string>) =>
    `module.exports = { ${Object.entries(o)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ')} };`;
  const write = (files: Record<string, Record<string, string>>) => {
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
    for (const [name, o] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body(o));
    // each case loads fresh files
    for (const key of Object.keys(require.cache)) if (key.startsWith(dir)) delete require.cache[key];
  };
  const host = { id: "'a'", name: "'A'", matchHost: '() => false' };
  const fallback = { ...host, ...full, fallback: 'true' };
  write({ 'a.cjs': { name: "'A'", matchHost: '() => false' } });
  assert.throws(() => listProviders(dir), /a\.cjs needs an id, a name and matchHost/);
  write({ 'a.cjs': { id: "'a'", matchHost: '() => false' } });
  assert.throws(() => listProviders(dir), /a\.cjs needs an id/);
  write({ 'a.cjs': { id: "'a'", name: "'A'" } });
  assert.throws(() => listProviders(dir), /a\.cjs needs an id/);
  write({ 'a.cjs': { ...host, readPullRequest: '() => null' } });
  assert.throws(() => listProviders(dir), /a\.cjs implements some operations but not readStackParents, draftPullRequest/);
  write({ 'a.cjs': { ...host, fallback: 'true' } });
  assert.throws(() => listProviders(dir), /a\.cjs is the fallback but implements no operations/);
  write({ 'a.cjs': fallback, 'b.cjs': host });
  assert.throws(() => listProviders(dir), /share an id/);
  write({ 'a.cjs': host });
  assert.throws(() => listProviders(dir), /Exactly one code-host provider must be the fallback/);
  write({ 'a.cjs': fallback, 'b.cjs': { ...fallback, id: "'b'" } });
  assert.throws(() => listProviders(dir), /Exactly one/);
  write({ 'a.cjs': fallback, 'notes.md': host });
  assert.deepEqual(
    listProviders(dir).map((p: any) => p.id),
    ['a'],
  );
});

test('a remote’s host is read from https, ssh and scp-like addresses; anything else names none', () => {
  assert.equal(remoteHost('https://GitLab.com/a/b.git\n'), 'gitlab.com');
  assert.equal(remoteHost('http://gitea.local/a/b'), 'gitea.local');
  assert.equal(remoteHost('ssh://git@ssh.dev.azure.com:22/v3/o/p/r'), 'ssh.dev.azure.com');
  assert.equal(remoteHost('git://codeberg.org/a/b'), 'codeberg.org');
  assert.equal(remoteHost('git@bitbucket.org:team/repo.git'), 'bitbucket.org');
  assert.equal(remoteHost('gitlab.com:grp/app.git'), 'gitlab.com');
  assert.equal(remoteHost('git+ssh://git@gitlab.com/grp/app'), 'gitlab.com');
  for (const none of ['/srv/repos/app.git', 'C:/repos/app', 'file:///srv/app.git', 'ssh:///srv/app.git', 'not a url', '', 7, null])
    assert.equal(remoteHost(none), null, String(none));
});

test('each remote picks its provider; GitHub, GitHub Enterprise and no remote stay with GitHub as before', () => {
  const cases: [string | null, string, boolean][] = [
    ['https://github.com/acme/app.git', 'github', true],
    ['git@github.com:acme/app.git', 'github', true],
    ['ssh://git@ssh.github.com:443/acme/app.git', 'github', true],
    ['https://www.github.com/acme/app', 'github', true],
    ['https://github.acme.corp/acme/app.git', 'github', true],
    [null, 'github', true],
    ['/srv/app.git', 'github', true],
    ['https://gitlab.com/acme/app.git', 'gitlab', true],
    ['git@gitlab.acme.corp:acme/app.git', 'gitlab', true],
    ['https://notgitlab.com/acme/app.git', 'github', true],
    ['https://bitbucket.org/acme/app.git', 'bitbucket', true],
    ['https://bitbucket.acme.corp/scm/app.git', 'bitbucketDataCenter', false],
    ['https://dev.azure.com/acme/app/_git/app', 'azureDevOps', true],
    ['git@ssh.dev.azure.com:v3/acme/app/app', 'azureDevOps', true],
    ['https://acme.visualstudio.com/app/_git/app', 'azureDevOps', true],
    ['https://codeberg.org/acme/app.git', 'gitea', true],
    ['https://gitea.com/acme/app.git', 'gitea', true],
    ['https://gitea.acme.corp/acme/app.git', 'gitea', true],
    ['https://forgejo.acme.corp/acme/app.git', 'gitea', true],
  ];
  for (const [remote, id, supported] of cases) {
    const p = providerOfRemote(remote);
    assert.deepEqual([p.id, p.supported], [id, supported], String(remote));
  }
});

test('a folder’s provider comes from its origin, and its run replays that one read instead of a second git', async () => {
  assert.equal((await providerOfFolder(folder(null).run, '/w')).host.id, 'github');
  const bitbucket = folder('https://bitbucket.acme.corp/scm/a/b.git');
  const { host } = await providerOfFolder(bitbucket.run, '/w');
  assert.deepEqual([host.id, host.supported], ['bitbucketDataCenter', false]);
  assert.equal((await providerOfFolder(folder('git@bitbucket.org:a/b.git').run, '/w')).host.id, 'bitbucket');
  assert.deepEqual(bitbucket.calls, [['git', ['remote', 'get-url', 'origin']]]);
  assert.deepEqual((await providerOfFolder(folder('git@gitlab.com:a/b.git').run, '/w')).host.id, 'gitlab');
  const github = folder('https://github.com/a/b');
  const at = await providerOfFolder(github.run, '/w');
  assert.equal(at.host.id, 'github');
  const opts = { cwd: '/w', timeout: 1 };
  // the first origin read in the folder is the saved answer
  assert.deepEqual(await at.run('git', ['remote', 'get-url', 'origin'], opts), {
    ok: true,
    stdout: 'https://github.com/a/b\n',
    stderr: '',
  });
  assert.equal(github.calls.length, 1);
  // anything else runs: another command, another folder, other arguments, and a second origin read
  await at.run('gh', ['remote', 'get-url', 'origin'], opts);
  await at.run('git', ['remote', 'get-url', 'origin'], { cwd: '/other', timeout: 1 });
  await at.run('git', ['remote', 'get-url', 'upstream'], opts);
  await at.run('git', ['remote', 'get-url'], opts);
  await at.run('git', ['remote', 'get-url', 'origin'], opts);
  assert.equal(github.calls.length, 6);
});

test('a link picks its provider by its https host; anything else goes to the fallback, which refuses it as before', () => {
  assert.equal(providerOfUrl('https://github.com/a/b/pull/1').id, 'github');
  assert.equal(providerOfUrl('https://gitlab.com/a/b/-/merge_requests/1').id, 'gitlab');
  for (const other of ['http://gitlab.com/a/b/-/merge_requests/1', 'not a link', '', null, 3])
    assert.equal(providerOfUrl(other).id, 'github', String(other));
  assert.equal(unsupportedUrl('https://github.com/a/b/pull/1'), null);
  assert.equal(unsupportedUrl('#12'), null);
  assert.equal(unsupportedUrl('https://gitlab.com/a/b/-/merge_requests/1'), null);
  assert.equal(providerOfUrl('https://bitbucket.org/a/b/pull-requests/1').id, 'bitbucket');
  assert.equal(unsupportedUrl('https://bitbucket.org/a/b/pull-requests/1'), null);
  assert.equal(providerOfUrl('https://bitbucket.acme.corp/projects/A/repos/b/pull-requests/1').id, 'bitbucketDataCenter');
  assert.equal(
    unsupportedUrl(' https://bitbucket.acme.corp/projects/A/repos/b/pull-requests/1 '),
    'Bitbucket Data Center isn’t supported yet (bitbucket.acme.corp): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.',
  );
});

test('an unsupported host answers every operation by name, in that operation’s own shape', async () => {
  const p = unsupportedHost({ id: 'bitbucketDataCenter', name: 'Bitbucket Data Center' }, 'bitbucket.acme.corp');
  const text =
    'Bitbucket Data Center isn’t supported yet (bitbucket.acme.corp): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.';
  assert.equal(p.text, text);
  assert.equal(
    unsupportedHost({ id: 'x', name: 'X' }, null).text,
    'X isn’t supported yet: MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.',
  );
  for (const op of OPERATIONS) assert.equal(typeof p[op], 'function', op);
  await assert.rejects(p.readPullRequest(), { message: text });
  await assert.rejects(p.readStackParents(), { message: text });
  const stacker = p.createStacker();
  await assert.rejects(stacker.candidates(), { message: text });
  await assert.rejects(stacker.stack(), { message: text });
  const refused = { status: 'refused', reason: 'unsupported_host', text, host: 'bitbucketDataCenter' };
  for (const op of ['draftPullRequest', 'createPullRequest', 'mergePullRequest']) assert.deepEqual(await p[op](), refused, op);
  const refusal = { ok: false, error: text, unsupported: 'bitbucketDataCenter' };
  for (const op of ['findStartSource', 'fetchPullRequest', 'fetchIssue']) assert.deepEqual(await p[op](), refusal, op);
});

test('starting a chat in a Bitbucket Data Center folder, or from its link, says it is unsupported and runs no gh', async () => {
  const bitbucket = folder('git@bitbucket.acme.corp:acme/app.git');
  const text =
    'Bitbucket Data Center isn’t supported yet (bitbucket.acme.corp): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.';
  assert.deepEqual(await findStartSource(bitbucket.run, '/w', '#12'), { ok: false, error: text, unsupported: 'bitbucketDataCenter' });
  assert.deepEqual(await findStartSource(bitbucket.run, '/w', 'https://bitbucket.acme.corp/projects/ACME/repos/app/pull-requests/3'), {
    ok: false,
    error:
      'Bitbucket Data Center isn’t supported yet (bitbucket.acme.corp): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.',
  });
  // a reference that names nothing keeps its own words
  assert.deepEqual(await findStartSource(bitbucket.run, '/w', 'eng-12'), {
    ok: false,
    error: 'Type # and a number, or paste a pull request’s or an issue’s link.',
  });
  assert.deepEqual(bitbucket.gh(), []);
  // the IPC the window starts from takes the same answers
  const handlers = new Map<string, (...a: any[]) => any>();
  registerPrSource(
    { handle: (c: string, h: any) => handlers.set(c, h) },
    { run: bitbucket.run, validWindow: () => {}, github: (w: any) => w() },
  );
  for (const channel of ['git:fetchPullRequest', 'git:issue'])
    assert.deepEqual(await handlers.get(channel)!({}, '/w', 12), { ok: false, error: text, unsupported: 'bitbucketDataCenter' }, channel);
  assert.deepEqual(bitbucket.gh(), []);
  // an invalid number is refused before anything runs, as it always was
  const before = bitbucket.calls.length;
  assert.deepEqual(await handlers.get('git:fetchPullRequest')!({}, '/w', 0), { ok: false, error: 'Invalid pull request number.' });
  assert.deepEqual(await handlers.get('git:issue')!({}, '/w', 1.5), { ok: false, error: 'Invalid issue number.' });
  assert.deepEqual(await handlers.get('git:issue')!({}, '/w', '3'), { ok: false, error: 'Invalid issue number.' });
  assert.equal(bitbucket.calls.length, before);
});

test('binding a chat’s monitor to a Bitbucket Data Center pull request says it is unsupported; GitLab and Bitbucket Cloud bind; any other value keeps its words', () => {
  const monitor = new PrMonitor({ load: () => [], save: () => {}, exists: () => true, changed: () => {} });
  assert.throws(() => monitor.configure('c', { url: 'https://bitbucket.acme.corp/projects/A/repos/b/pull-requests/1' }), {
    message:
      'Bitbucket Data Center isn’t supported yet (bitbucket.acme.corp): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.',
  });
  const words = 'Enter a GitHub, Bitbucket, Gitea or Azure DevOps pull request or GitLab merge request URL.';
  monitor.configure('d', { url: 'https://gitlab.com/A/b/-/merge_requests/1' });
  assert.equal(monitor.snapshot('d').url, 'https://gitlab.com/a/b/-/merge_requests/1');
  monitor.configure('e', { url: 'https://bitbucket.org/Acme/App/pull-requests/2' });
  assert.equal(monitor.snapshot('e').url, 'https://bitbucket.org/acme/app/pull-requests/2');
  assert.throws(() => monitor.configure('c', { url: 'nope' }), { message: words });
  assert.throws(() => monitor.configure('c', {}), { message: words });
});
