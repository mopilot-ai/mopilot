// The Gitea provider's create and merge through a fake Gitea API: the push and the new pull request, one that already exists, and a merge pinned to the head the user saw (head_commit_id), after the shared gate, with named refusals.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGitea, connectHost, pr, page, combined, status, unreachable, fail, ok, REPO, URL, HEAD, MOVED } from './support/fakeGitea.ts';

const require = createRequire(import.meta.url);
const { createPullRequest, mergePullRequest, mergeRefusal } = require('../electron/platform/codeHost/gitea/write.cjs');

const PR = `${REPO}/pulls/7`;
const MERGE = `POST ${PR}/merge`;
const BRANCH = { 'rev-parse --abbrev-ref HEAD': ok('feature\n') };
const INPUT = { title: ' Add the thing ', body: 'Why', base: 'develop', branch: 'feature' };
const SETTINGS = { default_branch: 'main', default_merge_style: 'squash', allow_merge_commits: true, allow_squash_merge: true };
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o: any = {}) => {
  const f = fakeGitea(routes, { git: BRANCH, ...o });
  restore = f.restore;
  return f;
};
const reads = (extra: Record<string, unknown> = {}) => ({
  [PR]: pr(),
  [combined(HEAD)]: { statuses: [{ id: 1, context: 'ci', status: 'success' }] },
  [REPO]: SETTINGS,
  ...extra,
});

test('create pushes the branch, then opens its pull request into the base, or the default branch', async () => {
  const f = fake({ [`POST ${REPO}/pulls`]: { html_url: 'https://codeberg.org/Acme/App/pulls/9' } });
  assert.deepEqual(await createPullRequest(f.run, '/w', INPUT), { status: 'created', url: 'https://codeberg.org/acme/app/pulls/9' });
  assert.ok(f.calls.some(([, a]) => a.join(' ') === 'push --set-upstream origin refs/heads/feature:refs/heads/feature'));
  assert.deepEqual(f.requests[0].body, { head: 'feature', base: 'develop', title: 'Add the thing', body: 'Why' });
  const main = fake({ [REPO]: { default_branch: 'trunk' }, [`POST ${REPO}/pulls`]: { html_url: URL } });
  await createPullRequest(main.run, '/w', { ...INPUT, base: '' });
  assert.equal(main.requests[1].body.base, 'trunk');
  assert.deepEqual(await createPullRequest(fake({ [REPO]: {} }).run, '/w', { ...INPUT, base: '' }), {
    status: 'refused',
    reason: 'gitea_failed',
    text: 'Codeberg refused the pull request: Gitea returned incomplete pull request data. Refresh to retry.',
  });
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pulls`]: {} }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'no_url',
    text: 'Codeberg created the pull request but did not return its link. Use “Track pull request…” to attach it.',
  });
});

test('create refuses bad input, another folder or branch, a failed push and a missing token, by name', async () => {
  const f = fake();
  const refused = async (input: any, reason: string, run = f.run) =>
    assert.equal((await createPullRequest(run, '/w', input)).reason, reason);
  await refused({ ...INPUT, title: ' ' }, 'invalid');
  await refused({ ...INPUT, title: 'x'.repeat(257) }, 'invalid');
  await refused({ ...INPUT, body: 5 }, 'invalid');
  await refused({ ...INPUT, base: '-x' }, 'invalid');
  await refused({ ...INPUT, branch: '' }, 'invalid');
  await refused(null, 'invalid');
  await refused(INPUT, 'not_gitea', fake({}, { origin: 'git@github.com:a/b.git' }).run);
  assert.equal(
    (await createPullRequest(fake({}, { git: { 'rev-parse --abbrev-ref HEAD': ok('HEAD\n') } }).run, '/w', INPUT)).text,
    'The folder is now on a detached commit, not feature. Reopen the form to start again.',
  );
  assert.equal(
    (await createPullRequest(fake({}, { git: { 'rev-parse --abbrev-ref HEAD': ok('other\n') } }).run, '/w', INPUT)).reason,
    'branch_changed',
  );
  const push = 'push --set-upstream origin refs/heads/feature:refs/heads/feature';
  assert.equal(
    (await createPullRequest(fake({}, { git: { ...BRANCH, [push]: fail('rejected') } }).run, '/w', INPUT)).text,
    'Couldn’t push feature: rejected',
  );
  assert.equal(
    (await createPullRequest(fake({}, { git: { ...BRANCH, [push]: fail('') } }).run, '/w', INPUT)).text,
    'Couldn’t push feature: git failed',
  );
  const none = fake();
  connectHost(null);
  assert.equal((await createPullRequest(none.run, '/w', INPUT)).reason, 'gitea_auth');
});

test('a pull request already open for the branch is the answer; a fork’s of that name is not', async () => {
  const exists = status(409, 'pull request already exists for these targets');
  const own = pr({ number: 3, html_url: 'https://codeberg.org/acme/app/pulls/3' });
  const fork = pr({
    number: 4,
    html_url: 'https://codeberg.org/acme/app/pulls/4',
    head: { ref: 'feature', sha: HEAD, repo: { full_name: 'x/fork' } },
  });
  const open = page(`${REPO}/pulls?state=open`);
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pulls`]: exists, [open]: [fork, own] }).run, '/w', INPUT), {
    status: 'exists',
    url: 'https://codeberg.org/acme/app/pulls/3',
  });
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pulls`]: exists, [open]: [fork] }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'gitea_failed',
    text: 'Codeberg refused the pull request: pull request already exists for these targets',
  });
  assert.equal(
    (await createPullRequest(fake({ [`POST ${REPO}/pulls`]: status(422, 'bad base') }).run, '/w', INPUT)).text,
    'Codeberg refused the pull request: bad base',
  );
});

test('merge re-reads, then merges the repository’s style pinned to the head the user saw', async () => {
  let merged = false;
  const f = fake({
    ...reads(),
    [PR]: () => (merged ? pr({ state: 'closed', merged: true }) : pr()),
    [MERGE]: () => ((merged = true), { text: '' }),
  });
  assert.deepEqual(await mergePullRequest(f.run, '/w', URL, HEAD.toUpperCase()), { status: 'merged', method: 'SQUASH' });
  assert.deepEqual(f.requests.find((r) => r.method === 'POST')!.body, { Do: 'squash', head_commit_id: HEAD });
  // a default the repository does not allow: the first allowed style
  let done = false;
  const other = fake({
    ...reads({ [REPO]: { default_merge_style: 'rebase', allow_merge_commits: true } }),
    [PR]: () => (done ? pr({ state: 'closed', merged: true }) : pr()),
    [MERGE]: () => ((done = true), {}),
  });
  assert.deepEqual(await mergePullRequest(other.run, '/w', URL, HEAD), { status: 'merged', method: 'MERGE' });
  // no style allowed: refused, nothing merged
  const none = fake(reads({ [REPO]: { default_merge_style: 'merge' } }));
  assert.deepEqual(await mergePullRequest(none.run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'protected',
    text: 'Codeberg allows no merge style for this repository. Open the pull request on Codeberg to merge it.',
  });
  assert.equal((await mergePullRequest(fake(reads({ [REPO]: null })).run, '/w', URL, HEAD)).reason, 'gitea_failed');
});

test('merge refuses a moved head, what the gate blocks, a changed chat and bad input, merging nothing', async () => {
  const merges = (f: ReturnType<typeof fake>) => f.paths().filter((p) => p.startsWith('POST'));
  const moved = fake(reads());
  assert.equal((await mergePullRequest(moved.run, '/w', URL, MOVED)).reason, 'head_moved');
  const failing = fake(reads({ [combined(HEAD)]: { statuses: [{ id: 1, context: 'ci', status: 'failure' }] } }));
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
  await assert.rejects(mergePullRequest(fake().run, '/w', URL, 'abc1234'), { message: 'Invalid pull request merge request' });
  assert.equal((await mergePullRequest(fake({ ...reads(), [PR]: status(401) }).run, '/w', URL, HEAD)).reason, 'gitea_auth');
});

test('what Gitea says after the merge call is the answer: merged, accepted, not known yet, or its refusal', async () => {
  const after = (answer: unknown) => fake({ ...reads(), [MERGE]: answer });
  assert.deepEqual(await mergePullRequest(after({}).run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Codeberg accepted the merge, but the pull request is not merged yet. Its row shows when it lands.',
  });
  assert.equal((await mergePullRequest(after(status(409, 'Merge conflict')).run, '/w', URL, HEAD)).reason, 'conflicts');
  assert.equal((await mergePullRequest(after(status(409, 'head out of date')).run, '/w', URL, HEAD)).reason, 'head_moved');
  // a 409 that names another cause is that cause's, in the host's words; a bare 409 is the head
  assert.deepEqual(await mergePullRequest(after(status(409, 'merge push out of date')).run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'gitea_failed',
    text: 'merge push out of date',
  });
  assert.equal((await mergePullRequest(after({ status: 409, text: '' }).run, '/w', URL, HEAD)).reason, 'head_moved');
  assert.deepEqual(await mergePullRequest(after(status(405, 'Please try again later')).run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'protected',
    text: 'Codeberg refused the merge: Please try again later',
  });
  assert.equal((await mergePullRequest(after(status(500, 'Internal')).run, '/w', URL, HEAD)).reason, 'gitea_failed');
  let reads2 = 0;
  const lost = fake({ ...reads(), [PR]: () => (++reads2 > 1 ? status(500) : pr()), [MERGE]: unreachable });
  assert.deepEqual(await mergePullRequest(lost.run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Codeberg didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.',
  });
  assert.deepEqual(mergeRefusal(new Error('branch is protected'), 'Gitea'), {
    status: 'refused',
    reason: 'protected',
    text: 'Gitea refused the merge: branch is protected',
  });
  assert.equal(mergeRefusal('odd', 'Gitea').reason, 'gitea_failed');
  assert.equal(mergeRefusal(new Error('head commit mismatch'), 'Gitea').reason, 'head_moved');
});
