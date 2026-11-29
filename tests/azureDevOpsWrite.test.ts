// The Azure DevOps provider's create and complete through a fake Azure DevOps API: the push and the new pull request, one already active, and a completion pinned to the head the user saw (lastMergeSourceCommit), after the shared gate, with named refusals.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  fakeAzure,
  connectOrg,
  pr,
  evaluation,
  list,
  status,
  unreachable,
  fail,
  ok,
  REPO,
  URL,
  HEAD,
  MOVED,
  EVALUATIONS,
} from './support/fakeAzureDevOps.ts';

const require = createRequire(import.meta.url);
const { createPullRequest, mergePullRequest, mergeRefusal, strategyOf } = require('../electron/platform/codeHost/azureDevOps/write.cjs');

const PR = `${REPO}/pullrequests/7`;
const BRANCH = { 'rev-parse --abbrev-ref HEAD': ok('feature\n') };
const INPUT = { title: ' Add the thing ', body: 'Why', base: 'develop', branch: 'feature' };
const EXISTING = `${REPO}/pullrequests?searchCriteria.status=active&searchCriteria.sourceRefName=${encodeURIComponent('refs/heads/feature')}&$top=100&$skip=0`;
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o: any = {}) => {
  const f = fakeAzure(routes, { git: BRANCH, ...o });
  restore = f.restore;
  return f;
};
const reads = (extra: Record<string, unknown> = {}) => ({
  [PR]: pr(),
  [EVALUATIONS]: list([evaluation('Build', 'approved')]),
  [`${REPO}/pullRequests/7/statuses`]: list([]),
  ...extra,
});

test('create pushes the branch, then opens its pull request into the base, or the default branch', async () => {
  const f = fake({ [`POST ${REPO}/pullrequests`]: { pullRequestId: 9 } });
  assert.deepEqual(await createPullRequest(f.run, '/w', INPUT), {
    status: 'created',
    url: 'https://dev.azure.com/contoso/my%20project/_git/web/pullrequest/9',
  });
  assert.ok(f.calls.some(([, a]) => a.join(' ') === 'push --set-upstream origin refs/heads/feature:refs/heads/feature'));
  assert.deepEqual(f.requests[0].body, {
    sourceRefName: 'refs/heads/feature',
    targetRefName: 'refs/heads/develop',
    title: 'Add the thing',
    description: 'Why',
  });
  const main = fake({ [REPO]: { defaultBranch: 'refs/heads/trunk' }, [`POST ${REPO}/pullrequests`]: { pullRequestId: 9 } });
  await createPullRequest(main.run, '/w', { ...INPUT, base: '' });
  assert.equal(main.requests[1].body.targetRefName, 'refs/heads/trunk');
  assert.equal(
    (await createPullRequest(fake({ [REPO]: { defaultBranch: 'trunk' } }).run, '/w', { ...INPUT, base: '' })).reason,
    'azure_failed',
  );
  assert.deepEqual(await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: {} }).run, '/w', INPUT), {
    status: 'refused',
    reason: 'no_url',
    text: 'Azure DevOps created the pull request but did not return its number. Use “Track pull request…” to attach it.',
  });
});

test('create refuses bad input, another folder or branch, a failed push and a missing token, by name', async () => {
  const f = fake();
  const refused = async (input: any, reason: string, run = f.run) =>
    assert.equal((await createPullRequest(run, '/w', input)).reason, reason);
  await refused({ ...INPUT, title: ' ' }, 'invalid');
  await refused({ ...INPUT, title: 'x'.repeat(257) }, 'invalid');
  await refused({ ...INPUT, body: 'x'.repeat(4001) }, 'invalid');
  await refused({ ...INPUT, base: '-x' }, 'invalid');
  await refused({ ...INPUT, branch: '' }, 'invalid');
  await refused(null, 'invalid');
  await refused(INPUT, 'not_azure', fake({}, { origin: 'git@github.com:a/b.git' }).run);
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
  connectOrg(null);
  assert.equal((await createPullRequest(none.run, '/w', INPUT)).reason, 'azure_auth');
});

test('a pull request already active for the branch is the answer; a fork’s of that name is not', async () => {
  const exists = status(409, 'TF401179: An active pull request for the source and target branch already exists.');
  const own = pr({ pullRequestId: 3 });
  const fork = pr({ pullRequestId: 4, forkSource: { repository: {} } });
  assert.deepEqual(
    await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: exists, [EXISTING]: list([fork, own]) }).run, '/w', INPUT),
    {
      status: 'exists',
      url: 'https://dev.azure.com/contoso/my%20project/_git/web/pullrequest/3',
    },
  );
  assert.equal(
    (await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: exists, [EXISTING]: list([fork]) }).run, '/w', INPUT)).reason,
    'azure_failed',
  );
  assert.equal(
    (await createPullRequest(fake({ [`POST ${REPO}/pullrequests`]: status(400, 'TF401398: bad') }).run, '/w', INPUT)).text,
    'Azure DevOps refused the pull request: TF401398: bad',
  );
});

test('completing re-reads, then completes pinned to the head the user saw, in the strategy the branch allows', async () => {
  let done = false;
  const f = fake({ ...reads(), [PR]: () => (done ? pr({ status: 'completed' }) : pr()), [`PATCH ${PR}`]: () => ((done = true), pr()) });
  assert.deepEqual(await mergePullRequest(f.run, '/w', URL, HEAD.toUpperCase()), { status: 'merged', method: 'MERGE' });
  assert.deepEqual(f.requests.find((r) => r.method === 'PATCH')!.body, {
    status: 'completed',
    lastMergeSourceCommit: { commitId: HEAD },
    completionOptions: { mergeStrategy: 'noFastForward', deleteSourceBranch: false },
  });
  // a merge-strategy policy that allows only squash
  let squashed = false;
  const squash = fake({
    ...reads({
      [EVALUATIONS]: list([
        evaluation('Build', 'approved'),
        evaluation('Require a merge strategy', 'approved', { settings: { allowSquash: true } }),
      ]),
    }),
    [PR]: () => (squashed ? pr({ status: 'completed' }) : pr()),
    [`PATCH ${PR}`]: () => ((squashed = true), {}),
  });
  assert.deepEqual(await mergePullRequest(squash.run, '/w', URL, HEAD), { status: 'merged', method: 'SQUASH' });
  assert.equal(strategyOf(null).strategy, 'noFastForward');
  assert.equal(strategyOf({ allowRebaseMerge: true }).method, 'REBASE');
  assert.equal(strategyOf({}), null);
  // an older policy says only whether it squashes
  assert.equal(strategyOf({ useSquashMerge: true }).strategy, 'squash');
  assert.equal(strategyOf({ useSquashMerge: false }).strategy, 'noFastForward');
  const none = fake(reads({ [EVALUATIONS]: list([evaluation('Build', 'approved'), evaluation('Require a merge strategy', 'approved')]) }));
  assert.deepEqual(await mergePullRequest(none.run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'protected',
    text: 'The branch’s merge-strategy policy allows no strategy MoPilot can use. Complete the pull request on Azure DevOps.',
  });
});

test('completing refuses a moved head, what the gate blocks, a changed chat and bad input, completing nothing', async () => {
  const patches = (f: ReturnType<typeof fake>) => f.paths().filter((p) => p.startsWith('PATCH'));
  const moved = fake(reads());
  assert.equal((await mergePullRequest(moved.run, '/w', URL, MOVED)).reason, 'head_moved');
  const failing = fake(reads({ [EVALUATIONS]: list([evaluation('Build', 'rejected')]) }));
  assert.deepEqual(await mergePullRequest(failing.run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'checks_failing',
    text: '1 check is failing.',
  });
  const blocked = fake(
    reads({ [EVALUATIONS]: list([evaluation('Build', 'approved'), evaluation('Minimum number of reviewers', 'rejected')]) }),
  );
  assert.equal((await mergePullRequest(blocked.run, '/w', URL, HEAD)).reason, 'protected');
  const retired = fake(reads());
  assert.equal((await mergePullRequest(retired.run, '/w', URL, HEAD, () => false)).reason, 'retired');
  for (const f of [moved, failing, blocked, retired]) assert.deepEqual(patches(f), []);
  await assert.rejects(mergePullRequest(fake().run, '/w', 'https://github.com/a/b/pull/1', HEAD), {
    message: 'Invalid pull request merge request',
  });
  await assert.rejects(mergePullRequest(fake().run, '/w', URL, 'abc1234'), { message: 'Invalid pull request merge request' });
  assert.equal((await mergePullRequest(fake({ ...reads(), [PR]: status(401) }).run, '/w', URL, HEAD)).reason, 'azure_auth');
});

test('what Azure DevOps says after the completion is the answer: merged, still completing, not known yet, or its refusal', async () => {
  const after = (answer: unknown) => fake({ ...reads(), [`PATCH ${PR}`]: answer });
  assert.deepEqual(await mergePullRequest(after(pr()).run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Azure DevOps is completing the pull request. Its row shows when it lands.',
  });
  assert.equal(
    (await mergePullRequest(after(status(409, 'TF401192: the lastMergeSourceCommit is not the latest')).run, '/w', URL, HEAD)).reason,
    'head_moved',
  );
  assert.equal((await mergePullRequest(after(status(400, 'The merge has conflicts')).run, '/w', URL, HEAD)).reason, 'conflicts');
  assert.deepEqual(await mergePullRequest(after(status(403, 'TF401027: You need the Contribute permission')).run, '/w', URL, HEAD), {
    status: 'refused',
    reason: 'protected',
    text: 'Azure DevOps refused the merge: TF401027: You need the Contribute permission',
  });
  assert.equal((await mergePullRequest(after(status(500, 'Internal')).run, '/w', URL, HEAD)).reason, 'azure_failed');
  let reads2 = 0;
  const lost = fake({ ...reads(), [PR]: () => (++reads2 > 1 ? status(500) : pr()), [`PATCH ${PR}`]: unreachable });
  assert.deepEqual(await mergePullRequest(lost.run, '/w', URL, HEAD), {
    status: 'accepted',
    text: 'Azure DevOps didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.',
  });
  assert.equal(mergeRefusal(new Error('blocked by policy')).reason, 'protected');
  assert.equal(mergeRefusal('odd').reason, 'azure_failed');
});
