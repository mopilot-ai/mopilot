// The pull request page's read in main (electron/platform/codeHost/github/page.cjs, ipc/codePages.cjs, bridge/codePages.cjs): GitHub's answer in the page's shape, each way a read can fail said by name, review threads that fail alone, the diff and its size limit, and the IPC's flag, window check and host selection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readPullRequestPage, readPullRequestDiff, pageOf, MAX_DIFF } = require('../electron/platform/codeHost/github/page.cjs');
const { registerCodePages } = require('../electron/app/ipc/codePages.cjs');
const { providerOfUrl } = require('../electron/platform/codeHost/index.cjs');
const bridge = require('../electron/bridge/codePages.cjs');

const URL_ = 'https://github.com/acme/demo/pull/7';
const raw = (more: Record<string, unknown> = {}) => ({
  number: 7,
  url: 'https://github.com/Acme/Demo/pull/7',
  title: 'Fix the parser',
  state: 'OPEN',
  isDraft: false,
  body: 'Body',
  author: { login: 'amy' },
  headRefName: 'fix/parser',
  baseRefName: 'main',
  headRefOid: 'abc',
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  files: [{ path: 'a.js', additions: 3, deletions: 1 }, { additions: 1 }, null],
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'BLOCKED',
  reviewDecision: 'CHANGES_REQUESTED',
  latestReviews: [
    { author: { login: 'bo' }, state: 'APPROVED' },
    { author: { login: 'cy' }, state: 'CHANGES_REQUESTED' },
    { author: { login: 'di' }, state: 'DISMISSED' },
  ],
  reviewRequests: [{ login: 'cy' }, { slug: 'acme/core' }, { name: 'Docs' }, {}],
  comments: [
    { id: 'c1', author: { login: 'amy' }, body: 'second', createdAt: '2026-01-02T00:00:00Z', url: 'https://github.com/x' },
    { author: null, body: 4, createdAt: null, url: 'javascript:alert(1)' },
  ],
  reviews: [
    { id: 'r1', author: { login: 'cy' }, state: 'CHANGES_REQUESTED', body: 'first', submittedAt: '2026-01-01T00:00:00Z' },
    { author: { login: 'bo' }, state: 'APPROVED', body: null },
    { author: { login: 'bo' }, state: 'COMMENTED', body: '  ' },
    { author: { login: 'bo' }, state: 'PENDING', body: 'draft' },
    { id: 'r2', author: { login: 'bo' }, state: 'COMMENTED', body: 'note', submittedAt: '2026-01-03T00:00:00Z' },
  ],
  statusCheckRollup: [
    {
      __typename: 'CheckRun',
      name: 'unit',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      detailsUrl: 'https://ci/1',
      startedAt: 'a',
      completedAt: 'b',
    },
    { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: '', detailsUrl: 'file:///etc' },
    { __typename: 'CheckRun', name: '' },
    { __typename: 'CheckRun', name: 'bare' },
    { __typename: 'StatusContext', context: 'gate', state: 'PENDING', targetUrl: 'https://ci/2', startedAt: 's' },
    { __typename: 'StatusContext', context: 'lint', state: 'SUCCESS' },
    { __typename: 'StatusContext', context: 'later', state: 'EXPECTED' },
    { __typename: 'StatusContext', state: 'SUCCESS' },
    { __typename: 'StatusContext', context: 'odd' },
  ],
  updatedAt: '2026-01-04T00:00:00Z',
  ...more,
});
const threads = {
  data: {
    repository: {
      pullRequest: {
        headRefOid: 'abc',
        reviewThreads: {
          pageInfo: { hasNextPage: false },
          nodes: [
            {
              id: 'T1',
              path: 'a.js',
              line: 2,
              diffSide: 'RIGHT',
              isResolved: false,
              isOutdated: false,
              comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'k', author: { login: 'cy' }, body: 'off by one', url: '' }] },
            },
          ],
        },
      },
    },
  },
};

type Answer = { ok: boolean; stdout?: string; stderr?: string; code?: unknown };
const gh = (view: Answer, graph: Answer = { ok: true, stdout: JSON.stringify(threads) }, diff: Answer = { ok: true, stdout: 'diff' }) => {
  const calls: string[][] = [];
  const run = async (_cmd: string, args: string[]) => {
    calls.push(args);
    const a = args[0] === 'api' ? graph : args[1] === 'diff' ? diff : view;
    return { stdout: '', stderr: '', ...a };
  };
  return { run, calls };
};
const ok = (value: unknown): Answer => ({ ok: true, stdout: JSON.stringify(value) });

test('a read answers the page: reviewers, conversation oldest first, checks, files and threads', async () => {
  const f = gh(ok(raw()));
  const r = await readPullRequestPage(f.run, '/home', 'https://github.com/Acme/Demo/pull/7');
  assert.equal(r.ok, true);
  const p = r.page;
  assert.deepEqual(
    [p.url, p.webUrl, p.repo, p.number, p.state],
    [URL_.toLowerCase(), 'https://github.com/Acme/Demo/pull/7', 'Acme/Demo', 7, 'open'],
  );
  assert.deepEqual(p.reviewers, [
    { login: 'bo', state: 'approved' },
    { login: 'cy', state: 'requested' },
    { login: 'acme/core', state: 'requested' },
    { login: 'Docs', state: 'requested' },
  ]);
  assert.deepEqual(
    p.comments.map((c: any) => [c.id, c.author, c.kind, c.body, c.url]),
    [
      ['comment-1', 'ghost', 'comment', '', null],
      ['review-1', 'bo', 'approved', '', null],
      ['r1', 'cy', 'changes', 'first', null],
      ['c1', 'amy', 'comment', 'second', 'https://github.com/x'],
      ['r2', 'bo', 'commented', 'note', null],
    ],
  );
  assert.deepEqual(
    p.checks.map((c: any) => [c.name, c.status, c.conclusion, c.url]),
    [
      ['unit', 'completed', 'failure', 'https://ci/1'],
      ['e2e', 'in_progress', null, null],
      ['bare', '', null, null],
      ['gate', 'in_progress', null, 'https://ci/2'],
      ['lint', 'completed', 'success', null],
      ['later', 'in_progress', null, null],
      ['odd', 'completed', '', null],
    ],
  );
  assert.deepEqual(p.files, [{ path: 'a.js', additions: 3, deletions: 1 }]);
  assert.equal(p.threads[0].comments[0].body, 'off by one');
  assert.deepEqual([p.threadsError, p.threadsLimited], [null, false]);
  assert.deepEqual(f.calls[0].slice(0, 3), ['pr', 'view', URL_]);
  assert.ok(f.calls[1].includes('number=7') && f.calls[1].includes('owner=acme'));
});

test('state, and what a sparse answer defaults to', () => {
  assert.equal(pageOf(raw({ isDraft: true }), URL_).state, 'draft');
  assert.equal(pageOf(raw({ state: 'MERGED', isDraft: true }), URL_).state, 'merged');
  assert.equal(pageOf(raw({ state: 'CLOSED' }), URL_).state, 'closed');
  const bare = pageOf({ url: URL_, title: 't', state: 'OPEN', headRefOid: 'h', statusCheckRollup: [], additions: -1, body: null }, URL_);
  assert.deepEqual(
    [bare.repo, bare.number, bare.author, bare.headRefName, bare.baseRefName, bare.additions, bare.body, bare.mergeable, bare.updatedAt],
    ['acme/demo', 0, 'ghost', '', '', 0, '', null, null],
  );
  for (const broken of [
    null,
    {},
    raw({ title: '' }),
    raw({ headRefOid: 1 }),
    raw({ state: 'X' }),
    raw({ statusCheckRollup: null }),
    raw({ url: 'https://github.com/acme/demo/pull/8' }),
    raw({ url: 'nope' }),
  ])
    assert.equal(pageOf(broken, URL_), null);
});

test('each failure is said by name', async () => {
  const cases: [Answer, string, RegExp][] = [
    [{ ok: false, code: 'ENOENT' }, 'no_cli', /isn’t installed/],
    [{ ok: false, stderr: 'To get started with GitHub CLI, please run:  gh auth login' }, 'signed_out', /not signed in/],
    [{ ok: false, stderr: 'API rate limit exceeded' }, 'rate_limited', /limiting/],
    [{ ok: false, stderr: 'GraphQL: Could not resolve to a PullRequest' }, 'not_found', /can’t find this pull request/],
    [{ ok: false, stderr: 'boom' }, 'failed', /couldn’t read/],
    [{ ok: false }, 'failed', /did not answer/],
    [ok({}), 'failed', /incomplete/],
    [{ ok: true, stdout: 'not json' }, 'failed', /incomplete/],
  ];
  for (const [answer, reason, words] of cases) {
    const r = await readPullRequestPage(gh(answer).run, '/home', URL_);
    assert.deepEqual([r.ok, r.reason], [false, reason]);
    assert.match(r.error, words);
  }
  for (const read of [readPullRequestPage, readPullRequestDiff]) {
    const f = gh(ok(raw()));
    const r = await read(f.run, '/home', 'https://example.com/x');
    assert.deepEqual([r.reason, f.calls.length], ['not_found', 0]);
  }
});

test('review comments that cannot be read leave the rest of the page', async () => {
  for (const graph of [{ ok: false, stderr: 'boom' }, { ok: true, stdout: 'nope' }, ok({ data: {} })]) {
    const r = await readPullRequestPage(gh(ok(raw()), graph).run, '/home', URL_);
    assert.equal(r.ok, true);
    assert.deepEqual(r.page.threads, []);
    assert.ok(r.page.threadsError);
  }
});

test('the diff, one too large for the window or for GitHub, and a failed read', async () => {
  assert.deepEqual(await readPullRequestDiff(gh(ok(raw())).run, '/home', URL_), { ok: true, diff: 'diff' });
  const big = await readPullRequestDiff(gh(ok(raw()), undefined, { ok: true, stdout: 'x'.repeat(MAX_DIFF + 1) }).run, '/home', URL_);
  assert.match(big.error, /too large/);
  const refused = await readPullRequestDiff(gh(ok(raw()), undefined, { ok: false, stderr: 'HTTP 406: diff exceeded' }).run, '/home', URL_);
  assert.match(refused.error, /too large/);
});

test('the IPC checks the window and the flag, and reads through the link’s code host on the GitHub queue', async () => {
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  let flag = false;
  let queued = 0;
  const f = gh(ok(raw()));
  const seen: unknown[] = [];
  registerCodePages(
    { handle: (c: string, h: any) => handlers.set(c, h) },
    {
      app: { getPath: (n: string) => `/${n}` },
      run: async (cmd: string, args: string[], opts: any) => {
        seen.push(opts.cwd);
        return cmd === 'gh' ? f.run(cmd, args) : { ok: true, stdout: '', stderr: '' };
      },
      validWindow: (e: unknown) => {
        if (e !== 'window') throw new Error('not a window');
      },
      github: (work: () => unknown) => {
        queued++;
        return work();
      },
      isFlagEnabled: (k: string) => k === 'shared.codeHost.pages' && flag,
    },
  );
  const call = (c: string, url: string, e = 'window') => handlers.get(c)!(e, url) as any;
  assert.throws(() => call('codePages:pullRequest', URL_, 'other'), /not a window/);
  assert.equal(call('codePages:pullRequest', URL_).error, 'These pages are turned off.');
  flag = true;
  assert.equal((await call('codePages:pullRequest', URL_)).ok, true);
  assert.equal((await call('codePages:diff', URL_)).ok, true);
  assert.equal(queued, 3);
  assert.deepEqual([...new Set(seen)], ['/home']);
  const gitlab = call('codePages:pullRequest', 'https://gitlab.com/a/b/-/merge_requests/1');
  assert.deepEqual([gitlab.reason, gitlab.error], ['unsupported', 'Pull request pages aren’t available for GitLab yet.']);
  assert.equal(typeof providerOfUrl(URL_).readPullRequestPage, 'function');
  assert.deepEqual(
    Object.values(bridge).map((m: any) => m.channel),
    [
      'codePages:pullRequest',
      'codePages:diff',
      'codePages:mergeOptions',
      'codePages:peek',
      'codePages:act',
      'codePages:issues',
      'codePages:issue',
    ],
  );
});

test('a git call from a provider does not wait in the GitHub queue', async () => {
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  let queued = 0;
  const provider = providerOfUrl(URL_);
  const real = provider.readPullRequestDiff;
  provider.readPullRequestDiff = (run: any, cwd: string) => run('git', ['status'], { cwd });
  try {
    registerCodePages(
      { handle: (c: string, h: any) => handlers.set(c, h) },
      {
        app: { getPath: () => '/home' },
        run: async () => 'git answered',
        validWindow: () => undefined,
        github: () => queued++,
        isFlagEnabled: () => true,
      },
    );
    assert.equal(await handlers.get('codePages:diff')!({}, URL_), 'git answered');
    assert.equal(queued, 0);
  } finally {
    provider.readPullRequestDiff = real;
  }
});

test('a moved repository’s link answers its pull request, read from where it is now', async () => {
  const f = gh(ok(raw({ url: 'https://github.com/NewOwner/Demo/pull/7' })));
  const r = await readPullRequestPage(f.run, '/home', URL_);
  assert.deepEqual([r.page.url, r.page.repo], ['https://github.com/newowner/demo/pull/7', 'NewOwner/Demo']);
  assert.ok(f.calls[1].includes('owner=newowner'));
});

test('an answer whose link names a repository with more than plain characters is refused, so none reaches a request', () => {
  for (const url of ['https://github.com/acme/de;mo/pull/7', 'https://github.com/acme/demo$(id)/pull/7'])
    assert.equal(pageOf(raw({ url }), url.toLowerCase()), null, url);
  // the URL parser drops a newline; the repository is named from the parsed link, never the raw answer
  assert.equal(pageOf(raw({ url: 'https://github.com/Acme/De\nmo/pull/7' }), URL_).repo, 'Acme/Demo');
});
