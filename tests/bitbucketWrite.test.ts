// The Bitbucket provider's create and merge through a fake Bitbucket API: the push and the new pull request, one that already exists, and a merge only while the head is the one the user saw, after the shared gate, with named refusals.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  fakeBitbucket,
  connectAccount,
  pr,
  values,
  first,
  status,
  unreachable,
  fail,
  ok,
  REPO,
  URL,
  HEAD,
  MOVED,
} from './support/fakeBitbucket.ts';

const require = createRequire(import.meta.url);
const { createPullRequest, mergePullRequest, mergeRefusal } = require('../electron/platform/codeHost/bitbucket/write.cjs');

const PR = `${REPO}/pullrequests/7`;
const COMMIT = `${REPO}/pullrequests/7/commits?pagelen=1`;
const STATUSES = `${REPO}/pullrequests/7/statuses?sort=-created_on&pagelen=50`;
const links = { commit: { href: `https://api.bitbucket.org/2.0/repositories/acme/app/commit/${HEAD}` } };
const DIFFSTAT = first(`${PR}/diffstat`);
const MERGE = `POST ${PR}/merge`;
const BRANCH = { 'rev-parse --abbrev-ref HEAD': ok('feature\n'), 'symbolic-ref --quiet --short HEAD': ok('feature\n') };
const INPUT = { title: ' Add the thing ', body: 'Why', base: 'develop', branch: 'feature' };
const EXISTING = `${REPO}/pullrequests?q=${encodeURIComponent('source.branch.name = "feature"')}&state=OPEN&pagelen=20`;
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o: any = {}) => {
  const f = fakeBitbucket(routes, { git: BRANCH, ...o });
  restore = f.restore;
  return f;
};
const reads = (extra: Record<string, unknown> = {}) => ({
  [PR]: pr(),
  [COMMIT]: values([{ hash: HEAD }]),
  [STATUSES]: values([{ key: 'ci', state: 'SUCCESSFUL', links }]),
  [DIFFSTAT]: values([]),
  ...extra,
});

test('create pushes the branch, then opens its pull request into the base', async () => {
  const f = fake({ [`POST ${REPO}/pullrequests`]: { links: { html: { href: 'https://bitbucket.org/Acme/App/pull-requests/9' } } } });
  assert.deepEqual(await createPullRequest(f.run, '/w', INPUT), {
    status: 'created',
    url: 'https://bitbucket.org/acme/app/pull-requests/9',
  });
  assert.ok(f.calls.some(([, a]) => a.join(' ') === 'push --set-upstream origin refs/heads/feature:refs/heads/feature'));
  assert.deepEqual(f.requests[0].body, {
    title: 'Add the thing',
    description: 'Why',
    source: { branch: { name: 'feature' } },
    destination: { branch: { name: 'develop' } },
  });
  // no base: the repository's main branch
  const main = fake({ [REPO]: { mainbranch: { name: 'trunk' } }, [`POST ${REPO}/pullrequests`]: { links: { html: { href: URL } } } });
  await createPullRequest(main.run, '/w', { ...INPUT, base: '' });
  assert.equal(main.requests[1].body.destination.branch.name, 'trunk');
  assert.deepEqual(await createPullRequest(fake({ [REPO]: { mainbranch: null } }).run, '/w', { ...INPUT, base: '' }), {
    status: 'refused',
    reason: 'bitbucket_failed',
    text: 'Bitbucket refused the pull request: Bitbucket returned incomplete pull request data. Refresh to retry.',
  });
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: {} }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'no_url',
    text: 'Bitbucket created the pull request but did not return its link. Use “Track pull request…” to attach it.',
  });
});

test('create refuses bad input, another folder or branch, a failed push and a refused token, by name', async () => {
  const f = fake();
  const refused = async (input: any, reason: string, run = f.run) =>
    assert.equal((await createPullRequest(run, '/w', input)).reason, reason);
  await refused({ ...INPUT, title: ' ' }, 'invalid');
  await refused({ ...INPUT, title: 'x'.repeat(257) }, 'invalid');
  await refused({ ...INPUT, body: 5 }, 'invalid');
  await refused({ ...INPUT, base: '-x' }, 'invalid');
  await refused({ ...INPUT, branch: '' }, 'invalid');
  await refused(null, 'invalid');
  await refused(INPUT, 'not_bitbucket', fake({}, { origin: 'git@github.com:a/b.git' }).run);
  assert.deepEqual(
    await createPullRequest(
      fake({}, { git: { 'rev-parse --abbrev-ref HEAD': ok('other\n'), 'symbolic-ref --quiet --short HEAD': ok('other\n') } }).run,
      '/w',
      INPUT,
    ),
    {
      status: 'refused',
      reason: 'branch_changed',
      text: 'The folder is now on other, not feature. Reopen the form to start again.',
    },
  );
  const push = 'push --set-upstream origin refs/heads/feature:refs/heads/feature';
  assert.deepEqual(await createPullRequest(fake({}, { git: { ...BRANCH, [push]: fail('rejected\n') } }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'push_failed',
    text: 'Couldn’t push feature: rejected',
  });
  assert.equal(
    (await createPullRequest(fake({}, { git: { ...BRANCH, [push]: fail('') } }).run, '/w', INPUT)).text,
    'Couldn’t push feature: git failed',
  );
  const none = fake();
  connectAccount(null);
  assert.deepEqual(await createPullRequest(none.run, '/w', INPUT), {
    status: 'refused',
    reason: 'bitbucket_auth',
    text: 'Bitbucket isn’t connected. Add your Bitbucket API token in Settings → Connectors, then try again.',
  });
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: status(400, 'Bad branch') }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'bitbucket_failed',
    text: 'Bitbucket refused the pull request: Bad branch',
  });
});

test('create refuses a detached folder by name', async () => {
  const detached = fake({}, { git: { 'rev-parse --abbrev-ref HEAD': ok('HEAD\n') } });
  assert.equal(
    (await createPullRequest(detached.run, '/w', INPUT)).text,
    'The folder is now on a detached commit, not feature. Reopen the form to start again.',
  );
});

test('a pull request already open for the branch is the answer; a fork’s of that name is not', async () => {
  const exists = status(400, 'There are already open pull requests from this branch.');
  const own = pr({ id: 3, links: { html: { href: 'https://bitbucket.org/acme/app/pull-requests/3' } } });
  const fork = pr({
    id: 4,
    links: { html: { href: 'https://bitbucket.org/acme/app/pull-requests/4' } },
    source: { ...pr().source, repository: { full_name: 'x/fork' } },
  });
  assert.deepEqual(
    await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: exists, [EXISTING]: values([fork, own]) }).run, '/w', INPUT),
    {
      status: 'exists',
      url: 'https://bitbucket.org/acme/app/pull-requests/3',
    },
  );
  assert.equal(
    (await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: exists, [EXISTING]: values([fork]) }).run, '/w', INPUT)).reason,
    'bitbucket_failed',
  );
  assert.equal(
    (await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: exists, [EXISTING]: {} }).run, '/w', INPUT)).reason,
    'bitbucket_failed',
  );
});

test('merge re-reads the pull request, then merges with its branch’s default strategy and the author’s close choice', async () => {
  let merged = false;
  const f = fake({
    ...reads(),
    [PR]: () => (merged ? pr({ state: 'MERGED' }) : pr()),
    [MERGE]: () => {
      merged = true;
      return pr({ state: 'MERGED' });
    },
  });
  assert.deepEqual(await mergePullRequest(f.run, '/w', URL, HEAD.toUpperCase()), { status: 'merged', method: 'SQUASH' });
  assert.deepEqual(f.requests.find((r) => r.method === 'POST')!.body, {
    type: 'pullrequest',
    merge_strategy: 'squash',
    close_source_branch: true,
  });
  // no default strategy said: Bitbucket's own, a plain merge
  let done = false;
  const plain = fake({
    ...reads(),
    [PR]: () =>
      done
        ? pr({ state: 'MERGED' })
        : pr({ destination: { ...pr().destination, branch: { name: 'main' } }, close_source_branch: undefined }),
    [MERGE]: () => {
      done = true;
      return {};
    },
  });
  assert.deepEqual(await mergePullRequest(plain.run, '/w', URL, HEAD), { status: 'merged', method: 'MERGE' });
  assert.deepEqual(plain.requests.find((r) => r.method === 'POST')!.body, { type: 'pullrequest' });
});

test('merge refuses a moved head, what the gate blocks, a changed chat and bad input, merging nothing', async () => {
  const merges = (f: ReturnType<typeof fake>) => f.paths().filter((p) => p.startsWith('POST'));
  const moved = fake(reads());
  assert.deepEqual(await mergePullRequest(moved.run, '/w', URL, MOVED), {
    status: 'refused',
    reason: 'head_moved',
    text: 'The pull request has new commits since you looked. Review them, then merge again.',
  });
  const failing = fake(reads({ [STATUSES]: values([{ key: 'ci', state: 'FAILED', links }]) }));
  assert.deepEqual(await mergePullRequest(failing.run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'checks_failing',
    text: '1 check is failing.',
  });
  const retired = fake(reads());
  assert.equal((await mergePullRequest(retired.run, '/w', URL, HEAD, () => false)).reason, 'retired');
  for (const f of [moved, failing, retired]) assert.deepEqual(merges(f), []);
  await assert.rejects(mergePullRequest(fake().run, '/w', 'https://github.com/a/b/pull/1', HEAD), {
    message: 'Invalid pull request merge request',
  });
  await assert.rejects(mergePullRequest(fake().run, '/w', URL, 'nope'), { message: 'Invalid pull request merge request' });
  assert.equal((await mergePullRequest(fake({ ...reads(), [PR]: status(401) }).run, '/w', URL, HEAD)).reason, 'bitbucket_auth');
});

test('what Bitbucket says after the merge call is the answer: merged, accepted, or its refusal', async () => {
  const after = (answer: unknown) => fake({ ...reads(), [MERGE]: answer });
  assert.deepEqual(await mergePullRequest(after({ task_status: 'PENDING' }).run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Bitbucket accepted the merge, but the pull request is not merged yet (Bitbucket is still finishing). Its row shows when it lands.',
  });
  assert.deepEqual(await mergePullRequest(after(status(400, 'Merge checks failed: 1 approval needed')).run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'protected',
    text: 'Bitbucket refused the merge: Merge checks failed: 1 approval needed',
  });
  assert.equal((await mergePullRequest(after(status(409, 'Merge conflict')).run, '/w', URL, HEAD)).reason, 'conflicts');
  assert.equal((await mergePullRequest(after(status(500, 'Internal')).run, '/w', URL, HEAD)).reason, 'bitbucket_failed');
  // a merge that timed out but landed is merged
  let calls = 0;
  const landed = fake({ ...reads(), [PR]: () => (++calls > 1 ? pr({ state: 'MERGED' }) : pr()), [MERGE]: unreachable });
  assert.deepEqual(await mergePullRequest(landed.run, '/w', URL, HEAD), { status: 'merged', method: 'SQUASH' });
  // no answer and an unreadable outcome: whether it merged is not known, never "nothing happened"
  let reads2 = 0;
  const lost = fake({ ...reads(), [PR]: () => (++reads2 > 1 ? status(500) : pr()), [MERGE]: unreachable });
  assert.deepEqual(await mergePullRequest(lost.run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Bitbucket didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.',
  });
  // an answered refusal with an unreadable outcome is the refusal
  let reads3 = 0;
  const refused = fake({ ...reads(), [PR]: () => (++reads3 > 1 ? status(500) : pr()), [MERGE]: status(500, 'Internal') });
  assert.equal((await mergePullRequest(refused.run, '/w', URL, HEAD)).reason, 'bitbucket_failed');
  // merged with commits pushed after the read: merged, and the user is told so
  let reads4 = 0;
  const moved = fake({
    ...reads(),
    [PR]: () => (++reads4 > 1 ? pr({ state: 'MERGED', source: { ...pr().source, commit: { hash: 'fedcba987654' } } }) : pr()),
    [`${PR}/commits?pagelen=1`]: () => values([{ hash: reads4 > 1 ? 'fedcba9876543210fedcba9876543210fedcba98' : HEAD }]),
    [MERGE]: {},
  });
  assert.deepEqual(await mergePullRequest(moved.run, '/w', URL, HEAD), {
    status: 'merged',
    method: 'SQUASH',
    text: 'Pull request merged, with commits pushed after you looked: Bitbucket’s merge cannot be pinned to a commit. Review what was merged.',
  });
  assert.deepEqual(mergeRefusal(new Error('branch restriction')), {
    status: 'refused',
    reason: 'protected',
    text: 'Bitbucket refused the merge: branch restriction',
  });
  assert.equal(mergeRefusal('odd').reason, 'bitbucket_failed');
});
