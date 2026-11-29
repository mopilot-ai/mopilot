// The GitLab provider's writes through a fake glab: pushing and opening a merge request, and the gated merge pinned to the head the user saw, with named refusals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGlab, fail, ok, mr, job, page, PROJECT, URL, HEAD, MOVED } from './support/fakeGlab.ts';

const require = createRequire(import.meta.url);
const { createPullRequest, mergePullRequest, glabRefusal } = require('../electron/platform/codeHost/gitlab/write.cjs');
const { SIGN_IN, NO_ANSWER } = require('../electron/platform/codeHost/gitlab/glab.cjs');

const ON_FEATURE = { 'rev-parse --abbrev-ref HEAD': ok('feature\n') };
const input = (extra: Record<string, unknown> = {}) => ({ title: ' Add it ', body: 'Why', base: 'main', branch: 'feature', ...extra });
const MRS = `${PROJECT}/merge_requests`;
const created = { web_url: URL };

test('creating pushes the branch, then opens its merge request into the chosen base', async () => {
  const fake = fakeGlab({ [`POST ${MRS}`]: created }, { git: ON_FEATURE });
  assert.deepEqual(await createPullRequest(fake.run, '/w', input()), { status: 'created', url: URL });
  assert.deepEqual(
    fake.calls.map(([c, a]) => [c, a.slice(0, 2).join(' ')]),
    [
      ['git', 'remote get-url'],
      ['git', 'rev-parse --abbrev-ref'],
      ['git', 'push --set-upstream'],
      ['glab', `api ${MRS}`],
    ],
  );
  assert.deepEqual(fake.calls[2][1], ['push', '--set-upstream', 'origin', 'refs/heads/feature:refs/heads/feature']);
  assert.deepEqual(fake.glab()[0].slice(2), [
    '--hostname',
    'gitlab.com',
    '--method',
    'POST',
    '--raw-field',
    'source_branch=feature',
    '--raw-field',
    'target_branch=main',
    '--raw-field',
    'title=Add it',
    '--raw-field',
    'description=Why',
  ]);
});

test('an empty base is the project’s default branch; an existing merge request is the answer', async () => {
  const fake = fakeGlab({ [PROJECT]: { default_branch: 'trunk' }, [`POST ${MRS}`]: created }, { git: ON_FEATURE });
  await createPullRequest(fake.run, '/w', input({ base: '' }));
  assert.ok(fake.glab()[1].includes('target_branch=trunk'));
  const exists = fakeGlab(
    {
      [`POST ${MRS}`]: fail(
        'glab: 409 Conflict (HTTP 409)',
        '{"message":["Another open merge request already exists for this source branch: !7"]}',
      ),
      // newest first: a fork's merge request from a branch of the same name is not this one
      [`${MRS}?source_branch=feature&state=opened&per_page=20`]: [
        mr({ iid: 9, web_url: 'https://gitlab.com/grp/sub/app/-/merge_requests/9', source_project_id: 5 }),
        mr(),
      ],
    },
    { git: ON_FEATURE },
  );
  assert.deepEqual(await createPullRequest(exists.run, '/w', input()), { status: 'exists', url: URL });
  // one that cannot be found again says GitLab's words
  const lost = fakeGlab(
    {
      [`POST ${MRS}`]: fail('Another open merge request already exists for this source branch'),
      [`${MRS}?source_branch=feature&state=opened&per_page=20`]: {},
    },
    { git: ON_FEATURE },
  );
  assert.deepEqual(await createPullRequest(lost.run, '/w', input()), {
    status: 'refused',
    reason: 'glab_failed',
    text: 'GitLab refused the merge request: Another open merge request already exists for this source branch',
  });
});

test('creating refuses by name: bad input, no GitLab origin, a moved branch, a failed push, sign-in, no link', async () => {
  const refused = async (routes: Record<string, unknown>, value: Record<string, unknown>, o: any = { git: ON_FEATURE }) =>
    createPullRequest(fakeGlab(routes, o).run, '/w', value);
  const reason = async (...a: Parameters<typeof refused>) => {
    const r: any = await refused(...a);
    return [r.reason, r.text];
  };
  for (const bad of [{ title: ' ' }, { title: 'x'.repeat(257) }, { title: 3 }])
    assert.deepEqual(await reason({}, input(bad)), ['invalid', 'Enter a title.']);
  assert.deepEqual(await reason({}, input({ body: 'x'.repeat(60_001) })), ['invalid', 'The description is too long.']);
  assert.deepEqual(await reason({}, input({ base: '-x' })), ['invalid', 'Enter a valid base branch.']);
  assert.deepEqual(await reason({}, input({ branch: 'a..b' })), ['invalid', 'The branch name is not valid.']);
  assert.equal(await createPullRequest(fakeGlab().run, '/w', null).then((r: any) => r.reason), 'invalid');
  assert.deepEqual(await reason({}, input(), { origin: 'https://github.com/a/b.git' }), [
    'not_gitlab',
    'This folder’s origin is not a GitLab project.',
  ]);
  assert.deepEqual(await reason({}, input(), { git: { 'rev-parse --abbrev-ref HEAD': ok('other\n') } }), [
    'branch_changed',
    'The folder is now on other, not feature. Reopen the form to start again.',
  ]);
  assert.deepEqual(await reason({}, input(), { git: { 'rev-parse --abbrev-ref HEAD': ok('HEAD\n') } }), [
    'branch_changed',
    'The folder is now on a detached commit, not feature. Reopen the form to start again.',
  ]);
  const push = 'push --set-upstream origin refs/heads/feature:refs/heads/feature';
  assert.deepEqual(await reason({}, input(), { git: { ...ON_FEATURE, [push]: fail('rejected') } }), [
    'push_failed',
    'Couldn’t push feature: rejected',
  ]);
  assert.deepEqual(await reason({}, input(), { git: { ...ON_FEATURE, [push]: fail('') } }), [
    'push_failed',
    'Couldn’t push feature: git failed',
  ]);
  assert.deepEqual(await reason({ [`POST ${MRS}`]: fail('glab: 401 Unauthorized (HTTP 401)') }, input()), ['glab_auth', SIGN_IN]);
  assert.deepEqual(await reason({ [`POST ${MRS}`]: fail('') }, input()), ['glab_failed', `GitLab refused the merge request: ${NO_ANSWER}`]);
  assert.deepEqual(await reason({ [PROJECT]: fail('glab: 401 Unauthorized') }, input({ base: '' })), ['glab_auth', SIGN_IN]);
  assert.deepEqual(await reason({ [PROJECT]: {} }, input({ base: '' })), [
    'glab_failed',
    'GitLab returned incomplete merge request data. Refresh to retry.',
  ]);
  for (const answer of [ok('not json'), { web_url: 'https://gitlab.com/x' }])
    assert.equal((await reason({ [`POST ${MRS}`]: answer }, input()))[0], 'no_url');
});

const MR = `${PROJECT}/merge_requests/7`;
const JOBS = page(`${PROJECT}/pipelines/50/jobs`);
const SETTINGS = { merge_method: 'merge', squash_option: 'default_off' };
/** A merge request that reads `before` until the merge, then `after`. */
function merging(o: { before?: any; after?: any; merge?: any; settings?: any } = {}) {
  let merged = false;
  const fake = fakeGlab({
    [MR]: () => (merged ? (o.after ?? mr({ state: 'merged' })) : (o.before ?? mr())),
    [JOBS]: [job()],
    [PROJECT]: o.settings ?? SETTINGS,
    [`PUT ${MR}/merge`]: () => {
      merged = true;
      return o.merge ?? ok({});
    },
  });
  return fake;
}

test('a merge re-reads the merge request and merges exactly the head the user saw', async () => {
  const fake = merging();
  assert.deepEqual(await mergePullRequest(fake.run, '/w', URL, HEAD), { status: 'merged', method: 'MERGE' });
  const write = fake.glab().find((a) => a[1] === `${MR}/merge`)!;
  assert.deepEqual(write.slice(2), [
    '--hostname',
    'gitlab.com',
    '--method',
    'PUT',
    '--raw-field',
    `sha=${HEAD}`,
    '--field',
    'squash=false',
  ]);
  // always and never are the project's; otherwise the merge request's own choice, else the project's default
  for (const [settings, own, method, squash] of [
    [{ merge_method: 'merge', squash_option: 'always' }, false, 'SQUASH', 'true'],
    [{ merge_method: 'rebase_merge', squash_option: 'default_on' }, undefined, 'SQUASH', 'true'],
    [{ merge_method: 'merge', squash_option: 'default_on' }, false, 'MERGE', 'false'],
    [{ merge_method: 'merge', squash_option: 'default_off' }, true, 'SQUASH', 'true'],
    [{ merge_method: 'ff', squash_option: 'never' }, true, 'FAST_FORWARD', 'false'],
  ] as const) {
    const f = merging({ settings, before: mr({ squash: own }) });
    assert.deepEqual(await mergePullRequest(f.run, '/w', URL, HEAD), { status: 'merged', method }, String(method));
    assert.ok(
      f
        .glab()
        .find((a) => a[1] === `${MR}/merge`)!
        .includes(`squash=${squash}`),
    );
  }
});

test('a merge refuses a moved head, anything the gate blocks and a retired chat before it writes', async () => {
  const refused = async (o: any, head = HEAD, current?: () => boolean) => {
    const fake = merging(o);
    const r: any = await mergePullRequest(fake.run, '/w', URL, head, current);
    assert.ok(!fake.endpoints().includes(`${MR}/merge`));
    return [r.reason, r.text];
  };
  assert.deepEqual(await refused({}, MOVED), [
    'head_moved',
    'The merge request has new commits since you looked. Review them, then merge again.',
  ]);
  assert.deepEqual(await refused({ before: mr({ detailed_merge_status: 'checking' }) }), [
    'computing',
    'GitLab is still working out whether this can merge. Refresh in a moment.',
  ]);
  assert.deepEqual(await refused({ before: mr({ has_conflicts: true }) }), [
    'conflicts',
    'This pull request has merge conflicts. Resolve them first.',
  ]);
  assert.deepEqual(await refused({ before: mr({ detailed_merge_status: 'not_approved' }) }), [
    'protected',
    'Branch protection is not satisfied: a required review or check is missing.',
  ]);
  assert.deepEqual(await refused({}, HEAD, () => false), ['retired', 'The chat or its pull request changed. Nothing was merged.']);
  assert.deepEqual(await refused({ settings: { merge_method: 'merge' } }), [
    'glab_failed',
    'GitLab returned incomplete merge request data. Refresh to retry.',
  ]);
  const signedOut = fakeGlab({ [MR]: fail('glab: 401 Unauthorized (HTTP 401)') });
  assert.deepEqual(await mergePullRequest(signedOut.run, '/w', URL, HEAD), { status: 'refused', reason: 'glab_auth', text: SIGN_IN });
  for (const [url, head] of [
    ['https://github.com/o/r/pull/1', HEAD],
    [URL, 'not-a-sha'],
    [URL, 3],
  ])
    await assert.rejects(mergePullRequest(fakeGlab().run, '/w', url, head), { message: 'Invalid pull request merge request' });
});

test('after the write, what GitLab says of the merge request is the answer, not glab’s exit', async () => {
  // merged although glab failed (killed at its time limit)
  assert.equal((await mergePullRequest(merging({ merge: fail('') }).run, '/w', URL, HEAD)).status, 'merged');
  // accepted, not merged yet
  const open = merging({ after: mr() });
  assert.equal((await mergePullRequest(open.run, '/w', URL, HEAD)).status, 'accepted');
  // refused: the row says why
  const moved = merging({
    after: mr(),
    merge: fail('glab: 409 Conflict (HTTP 409)', '{"message":"SHA does not match HEAD of source branch"}'),
  });
  assert.equal((await mergePullRequest(moved.run, '/w', URL, HEAD)).reason, 'head_moved');
  // the re-read itself failing is not taken for merged
  let reads = 0;
  const flaky = fakeGlab({
    [MR]: () => (++reads === 1 ? mr() : fail('glab: 502 (HTTP 502)')),
    [JOBS]: [job()],
    [PROJECT]: SETTINGS,
    [`PUT ${MR}/merge`]: fail('glab: 405 Method Not Allowed (HTTP 405)'),
  });
  assert.equal((await mergePullRequest(flaky.run, '/w', URL, HEAD)).reason, 'protected');
});

test('glab’s merge failures are named refusals', () => {
  const r = (text: string) => glabRefusal(text);
  assert.deepEqual(r('glab: 401 Unauthorized'), { status: 'refused', reason: 'glab_auth', text: SIGN_IN });
  assert.equal(r('SHA does not match HEAD of source branch').reason, 'head_moved');
  assert.equal(r('409 Conflict').reason, 'head_moved');
  assert.deepEqual(r('Merge conflicts must be resolved'), {
    status: 'refused',
    reason: 'conflicts',
    text: 'Merge conflicts must be resolved',
  });
  for (const text of [
    'glab: 403 Forbidden (HTTP 403)',
    '406 Not Acceptable: Branch cannot be merged',
    'protected branch',
    'approval required',
  ])
    assert.deepEqual(r(text), { status: 'refused', reason: 'protected', text: `GitLab refused the merge: ${text}` }, text);
  assert.deepEqual(r(''), { status: 'refused', reason: 'glab_failed', text: NO_ANSWER });
  assert.deepEqual(r('something else'), { status: 'refused', reason: 'glab_failed', text: 'something else' });
});
