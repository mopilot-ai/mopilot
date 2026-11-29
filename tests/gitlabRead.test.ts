// The GitLab provider's monitor read through a fake glab: a merge request's state, pipeline jobs, merge states, trusted discussion notes as events, and the merge requests it is stacked on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGlab, fail, ok, mr, job, page, PROJECT, URL, HEAD } from './support/fakeGlab.ts';

const require = createRequire(import.meta.url);
const { readPullRequest, readStackParents, classifyJob } = require('../electron/platform/codeHost/gitlab/read.cjs');
const glab = require('../electron/platform/codeHost/gitlab/glab.cjs');

const MR = `${PROJECT}/merge_requests/7`;
const JOBS = page(`${PROJECT}/pipelines/50/jobs`);
const INCOMPLETE = { message: 'GitLab returned incomplete merge request data. Refresh to retry.' };
const read = (routes: Record<string, unknown>, comments = false) => {
  const fake = fakeGlab({ [MR]: mr(), [JOBS]: [job()], ...routes });
  return { fake, pr: readPullRequest(fake.run, '/w', URL, comments) };
};

test('a passing merge request reads as the GitHub provider answers: no events, its checks passed, nothing in the way', async () => {
  const { fake, pr } = read({});
  assert.deepEqual(await pr, {
    url: URL,
    title: 'Add the thing',
    state: 'OPEN',
    head: HEAD,
    headRefName: 'feature',
    baseRefName: 'main',
    pending: 0,
    checksPassed: true,
    mergeable: 'MERGEABLE',
    mergeState: 'CLEAN',
    landing: false,
    failed: 0,
    events: [],
  });
  assert.deepEqual(fake.endpoints(), [MR, JOBS]);
  assert.deepEqual(fake.glab()[0], ['api', MR, '--hostname', 'gitlab.com']);
});

test('a fork’s pipeline runs in the fork: its jobs are read there, and an unreadable fork leaves the pipeline’s own status', async () => {
  const forked = { head_pipeline: { id: 50, status: 'failed', project_id: 9 }, source_project_id: 9 };
  const fork = read({ [MR]: mr(forked), [page('projects/9/pipelines/50/jobs')]: [job({ name: 'lint', status: 'failed' })] });
  assert.deepEqual(
    (await fork.pr).events.map((e: any) => e.text),
    ['Failing check: lint'],
  );
  assert.ok(!fork.fake.endpoints().includes(JOBS));
  for (const answer of [undefined, fail('glab: 403 Forbidden (HTTP 403)')]) {
    const hidden = await read({ [MR]: mr(forked), [JOBS]: undefined, [page('projects/9/pipelines/50/jobs')]: answer }).pr;
    assert.deepEqual([hidden.failed, hidden.events.map((e: any) => e.text)], [1, ['Failing check: pipeline']]);
  }
  const running = await read({ [MR]: mr({ head_pipeline: { id: 50, status: 'running', project_id: 9 } }) }).pr;
  assert.deepEqual([running.pending, running.checksPassed], [1, false]);
  // any other failure is not taken for no jobs
  await assert.rejects(read({ [JOBS]: fail('glab: 500 (HTTP 500)') }).pr, { message: 'glab: 500 (HTTP 500)' });
});

test('a merge request is read only from the folder’s own GitLab host', async () => {
  for (const origin of ['git@gitlab.example.com:grp/sub/app.git', 'https://github.com/grp/app.git', null]) {
    const fake = fakeGlab({ [MR]: mr() }, { origin });
    await assert.rejects(readPullRequest(fake.run, '/w', URL, false), {
      message: 'This chat’s folder is not a GitLab project on gitlab.com. Open the merge request from a folder cloned from there.',
    });
    assert.deepEqual(fake.glab(), []);
  }
});

test('pipeline jobs: a failure or a cancel is a failing check, an allowed failure is not, an unfinished job is pending', async () => {
  const jobs = [
    job({ id: 1, name: 'lint', status: 'failed' }),
    job({ id: 2, name: 'flaky', status: 'failed', allow_failure: true }),
    job({ id: 3, name: 'e2e', status: 'canceled', finished_at: null }),
    job({ id: 4, name: 'deploy', status: 'running' }),
    job({ id: 5, name: 'manual', status: 'manual' }),
    job({ id: 6, name: 'skipped', status: 'skipped' }),
  ];
  const pr = await read({ [MR]: mr({ head_pipeline: { id: 50, status: 'failed' } }), [JOBS]: jobs }).pr;
  assert.deepEqual(
    pr.events.map((e: any) => e.text),
    ['Failing check: lint', 'Failing check: e2e'],
  );
  assert.equal(new Set(pr.events.map((e: any) => e.key)).size, 2);
  assert.deepEqual([pr.failed, pr.pending, pr.checksPassed], [2, 1, false]);
  // a retried job is a new check: a new event key
  const retried = await read({
    [MR]: mr({ head_pipeline: { id: 50, status: 'failed' } }),
    [JOBS]: [job({ id: 9, name: 'lint', status: 'failed' })],
  }).pr;
  assert.notEqual(retried.events[0].key, pr.events[0].key);
});

test('a pipeline that failed with no failing job, or runs with no running job, still counts; no pipeline passes nothing', async () => {
  const broken = await read({ [MR]: mr({ head_pipeline: { id: 50, status: 'failed' } }), [JOBS]: [] }).pr;
  assert.deepEqual([broken.failed, broken.events.map((e: any) => e.text)], [1, ['Failing check: pipeline']]);
  const queued = await read({ [MR]: mr({ head_pipeline: { id: 50, status: 'pending' } }), [JOBS]: [] }).pr;
  assert.deepEqual([queued.pending, queued.checksPassed], [1, false]);
  const { fake, pr } = read({ [MR]: mr({ head_pipeline: null }) });
  assert.deepEqual([(await pr).checksPassed, (await pr).pending], [false, 0]);
  assert.deepEqual(fake.endpoints(), [MR]);
  const absent = { ...mr() } as any;
  delete absent.head_pipeline;
  assert.equal((await read({ [MR]: absent }).pr).checksPassed, false);
});

test('GitLab’s merge states map to the merge gate’s, and a merge robot is landing', async () => {
  const state = async (extra: Record<string, unknown>) => {
    const pr = await read({ [MR]: mr(extra) }).pr;
    return [pr.mergeable, pr.mergeState];
  };
  assert.deepEqual(await state({ has_conflicts: true, detailed_merge_status: 'conflict' }), ['CONFLICTING', 'DIRTY']);
  assert.deepEqual(await state({ detailed_merge_status: 'checking' }), ['UNKNOWN', 'UNKNOWN']);
  assert.deepEqual(await state({ detailed_merge_status: 'draft_status' }), ['MERGEABLE', 'DRAFT']);
  assert.deepEqual(await state({ draft: true }), ['MERGEABLE', 'DRAFT']);
  assert.deepEqual(await state({ detailed_merge_status: 'need_rebase' }), ['MERGEABLE', 'BEHIND']);
  assert.deepEqual(await state({ detailed_merge_status: 'not_approved' }), ['MERGEABLE', 'BLOCKED']);
  assert.deepEqual(await state({ detailed_merge_status: 'constructor' }), ['MERGEABLE', 'BLOCKED']);
  const conflict = await read({ [MR]: mr({ has_conflicts: true }) }).pr;
  assert.deepEqual(
    conflict.events.map((e: any) => e.text),
    ['This PR has merge conflicts.'],
  );
  assert.equal((await read({ [MR]: mr({ merge_when_pipeline_succeeds: true }) }).pr).landing, true);
  assert.equal((await read({ [MR]: mr({ labels: ['x', 'merge-on-green'] }) }).pr).landing, true);
  assert.equal((await read({ [MR]: mr({ labels: 'merge-on-green' }) }).pr).landing, false);
  for (const [state, want] of [
    ['merged', 'MERGED'],
    ['closed', 'CLOSED'],
    ['locked', 'CLOSED'],
  ])
    assert.equal((await read({ [MR]: mr({ state }) }).pr).state, want);
});

test('anything but a canonical merge request link, or an incomplete answer, is refused by name', async () => {
  const fake = fakeGlab();
  for (const bad of ['https://github.com/o/r/pull/1', 'https://gitlab.com/Grp/sub/app/-/merge_requests/7', 3])
    await assert.rejects(readPullRequest(fake.run, '/w', bad, false), { message: 'Enter a GitLab merge request URL.' });
  assert.deepEqual(fake.calls, []);
  for (const extra of [
    { web_url: 'https://gitlab.com/grp/sub/other/-/merge_requests/7' },
    { web_url: 'https://gitlab.example.com/grp/sub/app/-/merge_requests/7' },
    { iid: 8 },
    { title: '' },
    { state: 'reopened' },
    { state: 'toString' },
    { source_branch: 3 },
    { target_branch: '' },
    { source_project_id: 0 },
    { target_project_id: '1' },
    { sha: '' },
    { has_conflicts: 'no' },
    { detailed_merge_status: null },
    { head_pipeline: 'x' },
    { head_pipeline: { id: 'x', status: 'success' } },
    { head_pipeline: { id: 50, status: '' } },
  ])
    await assert.rejects(read({ [MR]: mr(extra) }).pr, INCOMPLETE, JSON.stringify(extra));
  await assert.rejects(read({ [MR]: [] }).pr, INCOMPLETE);
  await assert.rejects(read({ [MR]: ok('not json') }).pr, INCOMPLETE);
  await assert.rejects(read({ [JOBS]: { not: 'a list' } }).pr, INCOMPLETE);
  for (const bad of [null, job({ name: '' }), job({ status: 'weird' }), job({ allow_failure: 'no' })])
    await assert.rejects(read({ [JOBS]: [bad] }).pr, INCOMPLETE, JSON.stringify(bad));
});

test('glab’s failures say what to do: sign in, its own words, or that it did not answer', async () => {
  for (const words of ['glab: 401 Unauthorized (HTTP 401)', 'No token found. Run glab auth login', 'token has expired'])
    await assert.rejects(read({ [MR]: fail(words) }).pr, { message: glab.SIGN_IN }, words);
  await assert.rejects(read({ [MR]: fail('glab: 500 Internal Server Error (HTTP 500)') }).pr, {
    message: 'glab: 500 Internal Server Error (HTTP 500)',
  });
  await assert.rejects(read({ [MR]: fail('') }).pr, { message: glab.NO_ANSWER });
});

test('a list longer than a page reads the next page, and one longer than MoPilot reads at once is refused', async () => {
  const many = Array.from({ length: 100 }, (_, i) => job({ id: i, name: `j${i}`, status: 'running' }));
  const two = await read({ [JOBS]: many, [page(`${PROJECT}/pipelines/50/jobs`, 2)]: [job({ id: 200 })] }).pr;
  assert.equal(two.pending, 100);
  const endless = fakeGlab({ [MR]: mr() }, {});
  const run = async (cmd: string, args: string[], opts: any) =>
    args[1]?.startsWith(`${PROJECT}/pipelines/50/jobs`) ? ok(many) : endless.run(cmd, args, opts);
  await assert.rejects(readPullRequest(run, '/w', URL, false), {
    message: 'GitLab returned more than MoPilot reads at once. Refresh to retry.',
  });
});

const DISCUSSIONS = page(`${PROJECT}/merge_requests/7/discussions`);
const note = (extra: Record<string, unknown> = {}) => ({
  id: 100,
  type: null,
  body: 'Please rename this.',
  author: { id: 2, username: 'maintainer' },
  updated_at: '2026-11-27T01:00:00Z',
  system: false,
  ...extra,
});
const member = (id: number) => `${PROJECT}/members/all/${id}`;

test('trusted members’ notes and your own diff findings are feedback; replies, system notes and outsiders are not', async () => {
  const discussions = [
    { notes: [note(), note({ id: 101, author: { id: 3, username: 'me' } })] },
    { notes: [note({ id: 102, type: 'DiffNote', author: { id: 3, username: 'me' } })] },
    { notes: [note({ id: 103, author: { id: 3, username: 'me' } })] },
    { notes: [note({ id: 104, system: true, body: 'added 1 commit' })] },
    { notes: [note({ id: 105, author: { id: 4, username: 'reporter' } })] },
    { notes: [note({ id: 106, author: { id: 5, username: 'stranger' } })] },
    { notes: [note({ id: 107, body: '   ' }), note({ id: 108 })] },
  ];
  const { fake, pr } = read(
    {
      user: { username: 'me' },
      [DISCUSSIONS]: discussions,
      [member(2)]: { access_level: 30 },
      [member(4)]: { access_level: 20 },
    },
    true,
  );
  const answer = await pr;
  assert.deepEqual(
    answer.events.map((e: any) => e.text),
    [
      'New or edited review feedback from maintainer; note id 100.',
      'New or edited diff comment from your own account (a posted code review finding); note id 102.',
      'New or edited review feedback from maintainer; note id 108.',
    ],
  );
  // each author's membership is asked once
  assert.deepEqual(
    fake.endpoints().filter((e) => e.includes('/members/')),
    [member(2), member(4), member(5)],
  );
  // an edit is a new event; resolving its thread (a newer time, the same text) is not
  const again = async (extra: Record<string, unknown>) =>
    (await read({ user: { username: 'me' }, [DISCUSSIONS]: [{ notes: [note(extra)] }], [member(2)]: { access_level: 40 } }, true).pr)
      .events[0].key;
  assert.notEqual(await again({ body: 'Please rename it.' }), answer.events[0].key);
  assert.equal(await again({ updated_at: 'later', resolved: true }), answer.events[0].key);
});

test('notes are read only for an open merge request, and an unreadable author or note is not skipped silently', async () => {
  const merged = read({ [MR]: mr({ state: 'merged' }) }, true);
  await merged.pr;
  assert.ok(!merged.fake.endpoints().includes('user'));
  const routes = { user: { username: 'me' }, [DISCUSSIONS]: [{ notes: [note()] }] };
  await assert.rejects(read({ ...routes, [member(2)]: fail('glab: 500 (HTTP 500)') }, true).pr, { message: 'glab: 500 (HTTP 500)' });
  for (const bad of [ok('nope'), { access_level: 'high' }, []])
    await assert.rejects(read({ ...routes, [member(2)]: bad }, true).pr, INCOMPLETE, JSON.stringify(bad));
  await assert.rejects(read({ ...routes, user: {} }, true).pr, INCOMPLETE);
  for (const bad of [[null], [{ notes: 'x' }]]) await assert.rejects(read({ ...routes, [DISCUSSIONS]: bad }, true).pr, INCOMPLETE);
  for (const extra of [
    { id: 'x' },
    { author: null },
    { author: { id: 'x', username: 'a' } },
    { author: { id: 2, username: '' } },
    { body: null },
    { updated_at: '' },
    { system: 'no' },
  ])
    await assert.rejects(read({ ...routes, [DISCUSSIONS]: [{ notes: [note(extra)] }] }, true).pr, INCOMPLETE, JSON.stringify(extra));
  await assert.rejects(read({ ...routes, [DISCUSSIONS]: [{ notes: [null] }] }, true).pr, INCOMPLETE);
});

test('classifyJob names a job’s state the same way the read counts it', () => {
  assert.deepEqual(classifyJob(job({ status: 'pending' })), { name: 'unit', state: 'pending', failed: false, pending: true });
  assert.equal(classifyJob(job({ status: 'canceling' })).pending, true);
  assert.throws(() => classifyJob(null), INCOMPLETE);
});

const LIST = (branch: string) => `${PROJECT}/merge_requests?source_branch=${encodeURIComponent(branch)}&state=all&per_page=10`;
const parentMr = (iid: number, source: string, target: string, extra: Record<string, unknown> = {}) =>
  mr({ iid, web_url: `https://gitlab.com/grp/sub/app/-/merge_requests/${iid}`, source_branch: source, target_branch: target, ...extra });
const child = { url: URL, headRefName: 'feature', baseRefName: 'parent-a' };

test('the stack walks target branches up to the default branch, each parent with its pipeline as one check', async () => {
  const fake = fakeGlab({
    [PROJECT]: { default_branch: 'main' },
    [LIST('parent-a')]: [
      parentMr(6, 'parent-a', 'parent-b', { state: 'merged' }),
      parentMr(5, 'parent-a', 'parent-b'),
      parentMr(4, 'parent-a', 'x', { source_project_id: 9 }),
    ],
    [`${PROJECT}/merge_requests/5`]: parentMr(5, 'parent-a', 'parent-b', { head_pipeline: { id: 1, status: 'failed' } }),
    [LIST('parent-b')]: [parentMr(3, 'parent-b', 'main', { state: 'merged' })],
    [`${PROJECT}/merge_requests/3`]: parentMr(3, 'parent-b', 'main', { head_pipeline: { id: 2, status: 'running' } }),
  });
  const defaults = new Map();
  const parents = await readStackParents(fake.run, '/w', child, defaults);
  assert.deepEqual(parents, [
    {
      url: 'https://gitlab.com/grp/sub/app/-/merge_requests/5',
      title: 'Add the thing',
      state: 'OPEN',
      headRefName: 'parent-a',
      baseRefName: 'parent-b',
      failed: 1,
      pending: 0,
    },
    {
      url: 'https://gitlab.com/grp/sub/app/-/merge_requests/3',
      title: 'Add the thing',
      state: 'MERGED',
      headRefName: 'parent-b',
      baseRefName: 'main',
      failed: 0,
      pending: 1,
    },
  ]);
  assert.equal(defaults.get('gitlab.com/grp/sub/app'), 'main');
  // the default branch is read once per process
  const again = fakeGlab({});
  assert.deepEqual(await readStackParents(again.run, '/w', { ...child, baseRefName: 'main' }, defaults), []);
  assert.deepEqual(again.calls, []);
});

test('the stack stops at a branch with no merge request, a cycle, a retired read or five parents, and refuses bad data', async () => {
  const defaults = new Map([['gitlab.com/grp/sub/app', 'main']]);
  const none = fakeGlab({ [LIST('parent-a')]: [] });
  assert.deepEqual(await readStackParents(none.run, '/w', child, defaults), []);
  // a cycle: parent-a's merge request targets the child's own branch
  const cycle = fakeGlab({
    [LIST('parent-a')]: [parentMr(5, 'parent-a', 'feature')],
    [`${PROJECT}/merge_requests/5`]: parentMr(5, 'parent-a', 'feature', { head_pipeline: null }),
  });
  assert.equal((await readStackParents(cycle.run, '/w', child, defaults)).length, 1);
  await assert.rejects(
    readStackParents(none.run, '/w', child, defaults, () => false),
    { message: 'PR monitoring context changed' },
  );
  const routes: Record<string, unknown> = {};
  for (let i = 0; i < 7; i++) {
    routes[LIST(`b${i}`)] = [parentMr(10 + i, `b${i}`, `b${i + 1}`)];
    routes[`${PROJECT}/merge_requests/${10 + i}`] = {};
  }
  const deep = fakeGlab(routes);
  assert.equal((await readStackParents(deep.run, '/w', { ...child, baseRefName: 'b0' }, defaults)).length, 5);
  await assert.rejects(readStackParents(fakeGlab({ [LIST('parent-a')]: {} }).run, '/w', child, defaults), INCOMPLETE);
  await assert.rejects(readStackParents(fakeGlab({ [PROJECT]: {} }).run, '/w', child, new Map()), INCOMPLETE);
  for (const full of [[], { head_pipeline: 'x' }, { head_pipeline: { status: 3 } }])
    await assert.rejects(
      readStackParents(
        fakeGlab({ [LIST('parent-a')]: [parentMr(5, 'parent-a', 'main')], [`${PROJECT}/merge_requests/5`]: full }).run,
        '/w',
        child,
        defaults,
      ),
      INCOMPLETE,
      JSON.stringify(full),
    );
  await assert.rejects(readStackParents(none.run, '/w', { ...child, url: 'https://github.com/o/r/pull/1' }, defaults), {
    message: 'Enter a GitLab merge request URL.',
  });
});

test('a remote names its GitLab project in https, ssh and scp form; anything else names none', async () => {
  const p = (path: string, host = 'gitlab.com') => ({ host, path });
  assert.deepEqual(glab.projectOfRemote('https://gitlab.com/Grp/Sub/App.git\n'), p('grp/sub/app'));
  assert.deepEqual(glab.projectOfRemote('https://oauth2:tok@gitlab.example.com:8443/a/b/'), p('a/b', 'gitlab.example.com'));
  assert.deepEqual(glab.projectOfRemote('ssh://git@gitlab.com:2222/a/b.git'), p('a/b'));
  assert.deepEqual(glab.projectOfRemote('git@gitlab.com:a/b/c.git'), p('a/b/c'));
  assert.deepEqual(glab.projectOfRemote('gitlab.com:a/b'), p('a/b'));
  for (const none of ['https://github.com/a/b', 'https://gitlab.com/a', 'https://gitlab.com/a/-/b', 'nonsense', '', null, 4])
    assert.equal(glab.projectOfRemote(none), null, String(none));
  assert.equal(await glab.originProject(fakeGlab({}, { origin: null }).run, '/w'), null);
  assert.equal(glab.mergeRequestOf(null), null);
  // typed fields go as glab's --field
  const fake = fakeGlab({ 'PUT x': {} });
  await glab.api(fake.run, '/w', p('a/b'), 'x', { method: 'PUT', fields: { a: '1' }, typed: { b: 'true' } });
  assert.deepEqual(fake.glab()[0], ['api', 'x', '--hostname', 'gitlab.com', '--method', 'PUT', '--raw-field', 'a=1', '--field', 'b=true']);
});
