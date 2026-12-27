// The pull request page's actions and the link hover card in main (github/actions.cjs, github/peek.cjs, ipc/codePages.cjs): each action's gh call, GitHub's refusals in plain words, the merge pinned to the head the page showed and to a method the repository allows, thread replies, and the card's reads, cache and unreadable links.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { actOnPullRequest, readMergeOptions, reasonOf } = require('../electron/platform/codeHost/github/actions.cjs');
const { readLinkPeek, checkTotals, clearPeekCache } = require('../electron/platform/codeHost/github/peek.cjs');
const { registerCodePages } = require('../electron/app/ipc/codePages.cjs');
const { peekTarget, peekLinksIn } = require('../shared/linkPeek.mjs');

const URL_ = 'https://github.com/acme/demo/pull/7';
const HEAD = 'abc1234';
type R = { ok: boolean; stdout?: string; stderr?: string; code?: unknown };
const repo = (more: Record<string, unknown> = {}) => ({
  squashMergeAllowed: true,
  mergeCommitAllowed: false,
  rebaseMergeAllowed: true,
  viewerDefaultMergeMethod: 'REBASE',
  autoMergeAllowed: true,
  ...more,
});
/** A gh that answers by its first words and records every call. */
function gh(answers: Record<string, R | ((a: string[]) => R)>) {
  const calls: string[][] = [];
  const run = async (_c: string, args: string[]) => {
    calls.push(args);
    const key = args[0] === 'api' ? 'graphql' : `${args[0]} ${args[1]}`;
    const a = answers[key] ?? { ok: false, stderr: `no answer for ${key}` };
    return { stdout: '', stderr: '', ...(typeof a === 'function' ? a(args) : a) };
  };
  return { run, calls };
}
const json = (v: unknown): R => ({ ok: true, stdout: JSON.stringify(v) });
/** `after` answers the read of the state once gh pr merge has run. */
const mergeable = (head = HEAD, mergeStateStatus = 'BLOCKED', after: R = json({ state: 'MERGED' })) =>
  gh({
    'repo view': json(repo()),
    'pr view': (a) => (a.at(-1) === 'state' ? after : json({ headRefOid: head, mergeStateStatus })),
    'pr merge': { ok: true },
  });
const mergeCall = (f: { calls: string[][] }) => f.calls.find((a) => a[1] === 'merge');

beforeEach(() => clearPeekCache());

test('a review sends the verdict and its text, and asks for text where a verdict needs one', async () => {
  const f = gh({ 'pr review': { ok: true }, 'pr view': json({ headRefOid: HEAD }) });
  assert.deepEqual(await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'approve', body: '', head: HEAD }), {
    ok: true,
    done: 'approve',
  });
  assert.deepEqual(f.calls.splice(0, 2)[1], ['pr', 'review', URL_, '--approve']);
  f.calls.unshift(['approval']);
  await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'changes', body: ' fix it ' });
  assert.deepEqual(f.calls[1], ['pr', 'review', URL_, '--request-changes', '--body', 'fix it']);
  await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'comment', body: 'hm' });
  assert.equal(f.calls[2][3], '--comment');
  const empty = await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'changes', body: '  ' });
  assert.match(empty.error, /needs text/);
  for (const a of [
    { type: 'review', verdict: 'nope', body: '' },
    { type: 'review', verdict: 'comment', body: 'x'.repeat(70_000) },
  ])
    assert.match((await actOnPullRequest(f.run, '/h', URL_, a)).error, /incomplete/);
  assert.equal(f.calls.length, 3);
});

test('a review body that is not text is no body: an approval goes without one, a comment is refused', async () => {
  const f = gh({ 'pr review': { ok: true }, 'pr view': json({ headRefOid: HEAD }) });
  assert.deepEqual(await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'approve', body: 5, head: HEAD }), {
    ok: true,
    done: 'approve',
  });
  assert.deepEqual(f.calls[1], ['pr', 'review', URL_, '--approve']);
  assert.match((await actOnPullRequest(f.run, '/h', URL_, { type: 'review', verdict: 'comment', body: 5 })).error, /needs text/);
});

test('GitHub refusing an action is said in its own words, and sign-in and CLI problems by name', async () => {
  const own = gh({
    'pr view': json({ headRefOid: HEAD }),
    'pr review': { ok: false, stderr: 'GraphQL: Review Can not approve your own pull request (addPullRequestReview)' },
  });
  const r = await actOnPullRequest(own.run, '/h', URL_, { type: 'review', verdict: 'approve', body: '', head: HEAD });
  assert.deepEqual([r.ok, r.reason, r.error], [false, 'failed', 'GitHub said: Review Can not approve your own pull request']);
  const out = gh({ 'pr ready': { ok: false, stderr: 'gh auth login required: not logged in' } });
  assert.equal((await actOnPullRequest(out.run, '/h', URL_, { type: 'ready' })).reason, 'signed_out');
  const none = gh({ 'pr ready': { ok: false, code: 'ENOENT' } });
  assert.equal((await actOnPullRequest(none.run, '/h', URL_, { type: 'ready' })).reason, 'no_cli');
  const silent = gh({ 'pr ready': { ok: false } });
  assert.match((await actOnPullRequest(silent.run, '/h', URL_, { type: 'ready' })).error, /did not answer/);
  assert.equal(reasonOf({ stderr: 'Usage: gh\nX failed (op)', stdout: '' }), 'failed');
  assert.equal(reasonOf({ stderr: '', stdout: '' }), '');
});

test('an approval is sent only for the head the page showed', async () => {
  const approve = { type: 'review', verdict: 'approve', body: '', head: HEAD };
  const moved = gh({ 'pr view': json({ headRefOid: 'def5678' }), 'pr review': { ok: true } });
  assert.match((await actOnPullRequest(moved.run, '/h', URL_, approve)).error, /new commits.*then approve again/);
  assert.match((await actOnPullRequest(moved.run, '/h', URL_, { ...approve, head: undefined })).error, /incomplete/);
  const unread = gh({ 'pr view': { ok: false, stderr: 'rate limit exceeded' }, 'pr review': { ok: true } });
  assert.equal((await actOnPullRequest(unread.run, '/h', URL_, approve)).reason, 'rate_limited');
  assert.ok(![...moved.calls, ...unread.calls].some((a) => a[1] === 'review'));
});

test('mark ready runs gh pr ready', async () => {
  const f = gh({ 'pr ready': { ok: true } });
  assert.deepEqual(await actOnPullRequest(f.run, '/h', URL_, { type: 'ready' }), { ok: true, done: 'ready' });
  assert.deepEqual(f.calls[0], ['pr', 'ready', URL_]);
});

test('a link that is not a GitHub pull request, and an unknown action, are refused before gh', async () => {
  const f = gh({});
  assert.equal((await actOnPullRequest(f.run, '/h', 'https://gitlab.com/a/b', { type: 'ready' })).reason, 'not_found');
  assert.equal((await readMergeOptions(f.run, '/h', 'nope')).reason, 'not_found');
  assert.equal((await actOnPullRequest(f.run, '/h', URL_, { type: 'close' })).reason, 'unsupported');
  assert.equal((await actOnPullRequest(f.run, '/h', URL_, null)).reason, 'unsupported');
  assert.equal(f.calls.length, 0);
});

test('merge options list the allowed methods with the viewer default, and say when none is allowed', async () => {
  const f = gh({ 'repo view': json(repo()) });
  const r = await readMergeOptions(f.run, '/h', URL_);
  assert.deepEqual(r.options, { methods: ['squash', 'rebase'], default: 'rebase', auto: true });
  assert.equal(f.calls[0][2], 'acme/demo');
  const other = gh({ 'repo view': json(repo({ viewerDefaultMergeMethod: 'MERGE', autoMergeAllowed: false })) });
  assert.deepEqual((await readMergeOptions(other.run, '/h', URL_)).options, {
    methods: ['squash', 'rebase'],
    default: 'squash',
    auto: false,
  });
  const none = gh({ 'repo view': json(repo({ squashMergeAllowed: false, rebaseMergeAllowed: false })) });
  assert.equal((await readMergeOptions(none.run, '/h', URL_)).options.default, null);
  assert.equal((await readMergeOptions(gh({ 'repo view': { ok: true, stdout: 'x' } }).run, '/h', URL_)).reason, 'failed');
  assert.equal((await readMergeOptions(gh({ 'repo view': { ok: false, stderr: 'HTTP 404' } }).run, '/h', URL_)).reason, 'not_found');
});

test('a merge goes out with its method, pinned to the head the page showed', async () => {
  const f = mergeable();
  const r = await actOnPullRequest(f.run, '/h', URL_, { type: 'merge', method: 'squash', head: HEAD, auto: false });
  assert.deepEqual(r, { ok: true, done: 'merged' });
  assert.deepEqual(mergeCall(f), ['pr', 'merge', URL_, '--squash', '--match-head-commit', HEAD]);
  const auto = mergeable(HEAD, 'BLOCKED', json({ state: 'OPEN' }));
  assert.deepEqual(
    await actOnPullRequest(auto.run, '/h', URL_, { type: 'merge', method: 'rebase', head: HEAD.toUpperCase(), auto: true }),
    {
      ok: true,
      done: 'auto',
    },
  );
  assert.deepEqual(mergeCall(auto), ['pr', 'merge', URL_, '--rebase', '--match-head-commit', HEAD.toUpperCase(), '--auto']);
});

test('merge when checks pass is refused where gh would merge at once, and nothing is merged', async () => {
  const a = { type: 'merge', method: 'squash', head: HEAD, auto: true };
  for (const state of ['CLEAN', 'HAS_HOOKS', 'UNSTABLE']) {
    const f = mergeable(HEAD, state);
    const r = await actOnPullRequest(f.run, '/h', URL_, a);
    assert.equal(r.error, "These checks aren't required, so GitHub would merge right away.", state);
    assert.equal(mergeCall(f), undefined, state);
    // without "when checks pass" the same state merges
    assert.equal((await actOnPullRequest(mergeable(HEAD, state).run, '/h', URL_, { ...a, auto: false })).done, 'merged');
  }
});

test('a head read that names no merge state does not stand in the way of merging when checks pass', async () => {
  const f = mergeable(HEAD, null as never, json({ state: 'OPEN' }));
  await actOnPullRequest(f.run, '/h', URL_, { type: 'merge', method: 'squash', head: HEAD, auto: true });
  assert.ok(mergeCall(f)?.includes('--auto'));
});

test('only a state read back as MERGED is called merged', async () => {
  const done = async (after: R, auto = false) =>
    (await actOnPullRequest(mergeable(HEAD, 'BLOCKED', after).run, '/h', URL_, { type: 'merge', method: 'squash', head: HEAD, auto })).done;
  assert.equal(await done(json({ state: 'OPEN' })), 'queued');
  assert.equal(await done({ ok: false, stderr: 'HTTP 502' }), 'sent');
  assert.equal(await done({ ok: true, stdout: 'x' }), 'sent');
  assert.equal(await done({ ok: false }, true), 'auto');
  assert.equal(await done(json({ state: 'MERGED' }), true), 'merged');
});

test('a head that moved since the page loaded stops the merge before gh merges', async () => {
  const f = mergeable('def5678');
  const r = await actOnPullRequest(f.run, '/h', URL_, { type: 'merge', method: 'squash', head: HEAD, auto: false });
  assert.match(r.error, /new commits since you opened this page/);
  assert.ok(!f.calls.some((a) => a[1] === 'merge'));
  // and a move between the check and the merge is caught by GitHub's own pin
  const late = gh({
    'repo view': json(repo()),
    'pr view': json({ headRefOid: HEAD }),
    'pr merge': { ok: false, stderr: 'Head branch was modified. Review and try the merge again.' },
  });
  assert.match(
    (await actOnPullRequest(late.run, '/h', URL_, { type: 'merge', method: 'squash', head: HEAD, auto: false })).error,
    /new commits/,
  );
});

test('a merge method the repository does not allow, auto-merge it lacks, and a bad request are refused', async () => {
  const f = mergeable();
  const merge = { type: 'merge', method: 'merge', head: HEAD, auto: false };
  assert.match((await actOnPullRequest(f.run, '/h', URL_, merge)).error, /does not allow a merge commit/);
  const noAuto = gh({ 'repo view': json(repo({ autoMergeAllowed: false })), 'pr view': json({ headRefOid: HEAD }) });
  assert.match((await actOnPullRequest(noAuto.run, '/h', URL_, { ...merge, method: 'squash', auto: true })).error, /when checks pass/);
  for (const bad of [
    { ...merge, method: 'x' },
    { ...merge, head: 'zz' },
    { ...merge, head: undefined },
  ])
    assert.match((await actOnPullRequest(f.run, '/h', URL_, bad)).error, /incomplete/);
  assert.ok(!f.calls.some((a) => a[1] === 'merge'));
});

test('a merge GitHub refuses says its reason; repository and head reads that fail are named', async () => {
  const refused = gh({
    'repo view': json(repo()),
    'pr view': json({ headRefOid: HEAD }),
    'pr merge': { ok: false, stderr: 'X Pull request is not mergeable: the base branch policy prohibits the merge.' },
  });
  const m = { type: 'merge', method: 'squash', head: HEAD, auto: false };
  assert.match((await actOnPullRequest(refused.run, '/h', URL_, m)).error, /^GitHub said: Pull request is not mergeable/);
  const noRepo = gh({ 'repo view': { ok: false, stderr: 'HTTP 404' } });
  assert.equal((await actOnPullRequest(noRepo.run, '/h', URL_, m)).reason, 'not_found');
  const noPr = gh({ 'repo view': json(repo()), 'pr view': { ok: false, stderr: 'rate limit exceeded' } });
  assert.equal((await actOnPullRequest(noPr.run, '/h', URL_, m)).reason, 'rate_limited');
  const odd = gh({ 'repo view': json(repo()), 'pr view': json({ state: 'OPEN' }) });
  assert.equal((await actOnPullRequest(odd.run, '/h', URL_, m)).reason, 'failed');
});

test('a reply and a resolve go through GraphQL with the thread as a value, never in the query', async () => {
  const f = gh({ graphql: json({ data: {} }) });
  assert.deepEqual(await actOnPullRequest(f.run, '/h', URL_, { type: 'reply', thread: 'PRRT_abc=', body: ' thanks ' }), {
    ok: true,
    done: 'done',
  });
  assert.ok(f.calls[0].includes('thread=PRRT_abc=') && f.calls[0].includes('body=thanks'));
  assert.ok(!f.calls[0].some((a) => a.startsWith('query=') && a.includes('PRRT_abc')));
  await actOnPullRequest(f.run, '/h', URL_, { type: 'resolve', thread: 'PRRT_abc=', resolved: true });
  assert.match(f.calls[1].find((a) => a.startsWith('query='))!, /resolveReviewThread/);
  await actOnPullRequest(f.run, '/h', URL_, { type: 'resolve', thread: 'PRRT_abc=', resolved: false });
  assert.match(f.calls[2].find((a) => a.startsWith('query='))!, /unresolveReviewThread/);
  for (const a of [
    { type: 'reply', thread: 'bad id!', body: 'x' },
    { type: 'reply', thread: 'PRRT_abc', body: ' ' },
    { type: 'reply', thread: 'PRRT_abc', body: 'x'.repeat(70_000) },
  ])
    assert.match((await actOnPullRequest(f.run, '/h', URL_, a)).error, /Write a reply/);
  assert.match((await actOnPullRequest(f.run, '/h', URL_, { type: 'resolve', thread: '$(x)' })).error, /no longer on the page/);
  assert.equal(f.calls.length, 3);
  assert.match((await actOnPullRequest(f.run, '/h', URL_, { type: 'reply', thread: 'PRRT_abc', body: 5 })).error, /Write a reply/);
});

test('GraphQL refusing in its body, or gh failing, is reported', async () => {
  const errors = gh({ graphql: json({ errors: [{ message: 'Resource not accessible' }] }) });
  const a = { type: 'resolve', thread: 'PRRT_abc', resolved: true };
  assert.equal((await actOnPullRequest(errors.run, '/h', URL_, a)).error, 'GitHub said: Resource not accessible');
  const bare = gh({ graphql: json({ errors: [{}] }) });
  assert.match((await actOnPullRequest(bare.run, '/h', URL_, a)).error, /it refused this/);
  const down = gh({ graphql: { ok: false, stderr: 'HTTP 502' } });
  assert.equal((await actOnPullRequest(down.run, '/h', URL_, a)).reason, 'failed');
});

const peekRaw = (more: Record<string, unknown> = {}) => ({
  title: 'Fix it',
  state: 'OPEN',
  isDraft: false,
  author: { login: 'amy' },
  labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'odd', color: 'zz' }, { name: '' }],
  statusCheckRollup: [
    { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
    { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' },
    { __typename: 'StatusContext', state: 'PENDING' },
    { __typename: 'StatusContext', state: 'SUCCESS' },
  ],
  ...more,
});

test('the card for a pull request has title, state, author, labels and check totals; a draft says so', async () => {
  const f = gh({ 'pr view': json(peekRaw({ isDraft: true })) });
  const r = await readLinkPeek(f.run, '/h', URL_);
  assert.deepEqual(r.peek, {
    kind: 'pull',
    repo: 'acme/demo',
    number: 7,
    title: 'Fix it',
    state: 'draft',
    reason: null,
    author: 'amy',
    labels: [
      { name: 'bug', color: 'd73a4a' },
      { name: 'odd', color: null },
    ],
    checks: { total: 5, passed: 2, failed: 1, running: 2 },
  });
  assert.deepEqual(f.calls[0].slice(0, 3), ['pr', 'view', URL_]);
});

test('the card for an issue says why it closed and has no checks', async () => {
  const f = gh({ 'issue view': json({ title: 'Broken', state: 'CLOSED', stateReason: 'NOT_PLANNED', author: null, labels: null }) });
  const r = await readLinkPeek(f.run, '/h', 'https://github.com/acme/demo/issues/3');
  assert.deepEqual(
    [r.peek.kind, r.peek.state, r.peek.reason, r.peek.author, r.peek.labels, r.peek.checks],
    ['issue', 'closed', 'not planned', null, [], null],
  );
  const noRollup = gh({ 'pr view': json(peekRaw({ statusCheckRollup: undefined })) });
  assert.equal((await readLinkPeek(noRollup.run, '/h', 'https://github.com/acme/demo/pull/9')).peek.checks, null);
  assert.deepEqual(checkTotals([]), { total: 0, passed: 0, failed: 0, running: 0 });
});

test('answers are kept a few minutes per link, and only an answer is kept', async () => {
  const f = gh({ 'pr view': json(peekRaw()) });
  await readLinkPeek(f.run, '/h', URL_);
  await readLinkPeek(f.run, '/h', URL_.toUpperCase().replace('HTTPS://GITHUB.COM/ACME/DEMO/PULL', 'https://github.com/acme/demo/pull'));
  assert.equal(f.calls.length, 1);
  let signedIn = false;
  const g = gh({ 'pr view': () => (signedIn ? json(peekRaw()) : { ok: false, stderr: 'gh auth login required' }) });
  const other = 'https://github.com/acme/demo/pull/8';
  assert.equal((await readLinkPeek(g.run, '/h', other)).reason, 'signed_out');
  signedIn = true;
  assert.equal((await readLinkPeek(g.run, '/h', other)).ok, true);
  assert.equal(g.calls.length, 2);
});

test('a link the account cannot read answers not_found (and that is kept); odd data and other links say nothing', async () => {
  const f = gh({ 'pr view': { ok: false, stderr: 'GraphQL: Could not resolve to a PullRequest with the number of 404.' } });
  const link = 'https://github.com/acme/private/pull/404';
  assert.equal((await readLinkPeek(f.run, '/h', link)).reason, 'not_found');
  await readLinkPeek(f.run, '/h', link);
  assert.equal(f.calls.length, 1);
  assert.equal(
    (await readLinkPeek(gh({ 'pr view': json({ state: 'OPEN' }) }).run, '/h', 'https://github.com/a/b/pull/1')).reason,
    'failed',
  );
  assert.equal((await readLinkPeek(gh({}).run, '/h', 'https://gitlab.com/a/b/-/merge_requests/1')).reason, 'unsupported');
});

test('a read that throws is a refusal, not a rejection', async () => {
  const run = async () => {
    throw new Error('spawn failed');
  };
  assert.deepEqual(await readLinkPeek(run, '/h', 'https://github.com/a/b/pull/5'), {
    ok: false,
    reason: 'failed',
    error: 'GitHub did not answer.',
  });
});

test('which links get a card: github pull request and issue links only, and the ones in a line of terminal text', () => {
  assert.deepEqual(peekTarget(' https://github.com/Acme/Demo/pull/7/ '), {
    kind: 'pull',
    repo: 'Acme/Demo',
    number: 7,
    url: 'https://github.com/Acme/Demo/pull/7',
  });
  assert.equal(peekTarget('https://github.com/a/b/issues/3')?.kind, 'issue');
  for (const no of [
    'https://github.com/a/b/pull/0',
    'https://github.com/a/b/pulls',
    'http://github.com/a/b/pull/1',
    'https://evil.com/a/b/pull/1',
    4,
    null,
  ])
    assert.equal(peekTarget(no), null);
  assert.deepEqual(
    peekLinksIn('see https://github.com/a/b/pull/12, and https://github.com/c/d/issues/5. ok https://github.com/a/b/pull/1/files'),
    [
      { text: 'https://github.com/a/b/pull/12', start: 4, end: 34 },
      { text: 'https://github.com/c/d/issues/5', start: 40, end: 71 },
    ],
  );
});

test('the channels: a window check, the flag, the host chosen by link, and no action for a host without them', async () => {
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  let flag = true;
  const f = mergeable();
  registerCodePages(
    { handle: (c: string, h: any) => handlers.set(c, h) },
    {
      app: { getPath: () => '/home' },
      run: (cmd: string, args: string[]) => f.run(cmd, args),
      validWindow: (e: unknown) => {
        if (e !== 'window') throw new Error('not a window');
      },
      github: (work: () => unknown) => work(),
      isFlagEnabled: () => flag,
    },
  );
  const call = (c: string, ...a: unknown[]) => handlers.get(c)!('window', ...a) as any;
  assert.throws(() => handlers.get('codePages:act')!('other', URL_, {}), /not a window/);
  assert.deepEqual(await call('codePages:act', URL_, { type: 'merge', method: 'squash', head: HEAD, auto: false }), {
    ok: true,
    done: 'merged',
  });
  assert.equal((await call('codePages:mergeOptions', URL_)).options.default, 'rebase');
  assert.equal(
    call('codePages:act', 'https://gitlab.com/a/b/-/merge_requests/1', {}).error,
    'Pull request actions aren’t available for GitLab yet.',
  );
  assert.equal(call('codePages:peek', 'https://gitlab.com/a/b/-/merge_requests/1').reason, 'unsupported');
  flag = false;
  assert.equal(call('codePages:act', URL_, { type: 'ready' }).error, 'These pages are turned off.');
});
