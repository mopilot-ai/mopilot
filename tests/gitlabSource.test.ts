// Starting a chat from a GitLab merge request or issue through a fake glab: which one a reference names, fetching a merge request's head, an issue's quoted text, and named refusals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGlab, fail, ok, mr, PROJECT, URL } from './support/fakeGlab.ts';

const require = createRequire(import.meta.url);
const gitlab = require('../electron/platform/codeHost/providers/gitlab.cjs');
const { findStartSource: startSource } = require('../electron/platform/startSource.cjs');
const { SIGN_IN, NO_ANSWER } = require('../electron/platform/codeHost/gitlab/glab.cjs');

const MR = `${PROJECT}/merge_requests/7`;
const ISSUE = `${PROJECT}/issues/7`;
const ISSUE_URL = 'https://gitlab.com/grp/sub/app/-/issues/7';
const issue = (extra: Record<string, unknown> = {}) => ({
  iid: 7,
  title: 'Crash\non save',
  web_url: ISSUE_URL,
  state: 'opened',
  description: 'It crashes.',
  ...extra,
});
const found = {
  ok: true,
  number: 7,
  title: 'Add the thing',
  url: URL,
  state: 'OPEN',
  base: 'main',
  head: 'feature',
  fork: false,
  own: true,
  checkout: 'feature',
};
const ref = (extra: Record<string, unknown> = {}) => ({ number: 7, repo: null, kind: null, host: null, ...extra });

test('!7 and a merge request’s link find the merge request; #7 and an issue’s link find the issue', async () => {
  const fake = fakeGlab({ [MR]: mr(), [ISSUE]: issue() });
  assert.deepEqual(await startSource(fake.run, '/w', '!7'), found);
  assert.deepEqual(await startSource(fake.run, '/w', `${URL}/diffs`), found);
  const asIssue = { ok: true, kind: 'issue', number: 7, title: 'Crash on save', url: ISSUE_URL, state: 'OPEN' };
  assert.deepEqual(await startSource(fake.run, '/w', '#7'), asIssue);
  assert.deepEqual(await startSource(fake.run, '/w', ISSUE_URL), asIssue);
  assert.deepEqual(await startSource(fake.run, '/w', 'https://gitlab.com/grp/sub/app/-/work_items/7'), asIssue);
  // the origin is read once per lookup: the provider's read replays the selection's
  const one = fakeGlab({ [MR]: mr() });
  await startSource(one.run, '/w', '!7');
  assert.equal(one.calls.filter(([c]) => c === 'git').length, 1);
});

test('#7 with no issue is the merge request; with neither it says so; a fork or closed one is a copy', async () => {
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [MR]: mr() }).run, '/w', ref()), found);
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({}).run, '/w', ref()), {
    ok: false,
    error: 'grp/sub/app has no issue or merge request #7.',
  });
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({}).run, '/w', ref({ kind: 'issue' })), {
    ok: false,
    error: 'grp/sub/app has no issue #7.',
    missing: 'grp/sub/app',
  });
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({}).run, '/w', ref({ kind: 'pull' })), {
    ok: false,
    error: 'grp/sub/app has no merge request !7.',
    missing: 'grp/sub/app',
  });
  // an issue that cannot be read is not taken for a missing one
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [ISSUE]: fail('glab: 401 Unauthorized') }).run, '/w', ref()), {
    ok: false,
    error: SIGN_IN,
  });
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [MR]: fail('') }).run, '/w', ref()), { ok: false, error: NO_ANSWER });
  const fork = await gitlab.findStartSource(fakeGlab({ [MR]: mr({ source_project_id: 9 }) }).run, '/w', ref({ kind: 'pull' }));
  assert.deepEqual([fork.fork, fork.own, fork.checkout], [true, false, 'mr/7']);
  const closed = await gitlab.findStartSource(fakeGlab({ [MR]: mr({ state: 'closed' }) }).run, '/w', ref({ kind: 'pull' }));
  assert.deepEqual([closed.own, closed.checkout, closed.state], [false, 'mr/7', 'CLOSED']);
});

test('a reference on another host or project, a folder with no GitLab origin and bad answers are refused by name', async () => {
  const fake = fakeGlab({ [MR]: mr() });
  assert.deepEqual(await gitlab.findStartSource(fake.run, '/w', ref({ kind: 'pull', host: 'gitlab.example.com', repo: 'grp/sub/app' })), {
    ok: false,
    error: 'That merge request is on gitlab.example.com, not on gitlab.com.',
  });
  assert.deepEqual(await gitlab.findStartSource(fake.run, '/w', ref({ kind: 'issue', host: 'gitlab.com', repo: 'grp/other' })), {
    ok: false,
    error: 'That issue is in grp/other, not in grp/sub/app.',
  });
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({}, { origin: null }).run, '/w', ref()), {
    ok: false,
    error: 'This folder’s origin is not a GitLab project.',
  });
  const incomplete = { ok: false, error: 'GitLab returned incomplete merge request data. Try again.' };
  for (const answer of [mr({ title: '' }), mr({ source_branch: '-x' }), mr({ target_branch: 'a..b' })])
    assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [MR]: answer }).run, '/w', ref({ kind: 'pull' })), incomplete);
  assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [MR]: ok('not json') }).run, '/w', ref({ kind: 'pull' })), {
    ok: false,
    error: 'GitLab returned incomplete data. Try again.',
  });
  assert.deepEqual(
    await gitlab.findStartSource(fakeGlab({ [MR]: fail('glab: 403 Forbidden (HTTP 403)') }).run, '/w', ref({ kind: 'pull' })),
    {
      ok: false,
      error: 'GitLab CLI can’t see grp/sub/app. Sign in with an account that can read it: run `glab auth login`.',
    },
  );
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => warned.push(m);
  try {
    assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [MR]: fail('glab: 502 Bad Gateway') }).run, '/w', ref({ kind: 'pull' })), {
      ok: false,
      error: 'GitLab CLI couldn’t look up !7. Try again.',
    });
    assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [ISSUE]: fail('glab: 502 Bad Gateway') }).run, '/w', ref({ kind: 'issue' })), {
      ok: false,
      error: 'GitLab CLI couldn’t look up #7. Try again.',
    });
  } finally {
    console.warn = warn;
  }
  assert.equal(warned.length, 2);
  for (const bad of [
    issue({ iid: 8 }),
    issue({ title: 3 }),
    issue({ web_url: null }),
    issue({ state: 'all' }),
    issue({ state: 'constructor' }),
    null,
  ])
    assert.deepEqual(await gitlab.findStartSource(fakeGlab({ [ISSUE]: bad }).run, '/w', ref({ kind: 'issue' })), {
      ok: false,
      error: 'GitLab returned incomplete issue data. Try again.',
    });
});

test('fetching a merge request fetches its own branch, or a copy of its head for a fork or a closed one', async () => {
  const fetches = (routes: Record<string, unknown>, git: Record<string, any> = {}) => {
    const fake = fakeGlab(routes, { git });
    return { fake, result: gitlab.fetchPullRequest(fake.run, '/w', 7) };
  };
  const own = fetches({ [MR]: mr() });
  assert.deepEqual(await own.result, found);
  assert.deepEqual(own.fake.calls.at(-1), ['git', ['fetch', '--no-tags', 'origin', '+refs/heads/feature:refs/remotes/origin/feature']]);
  const fork = fetches({ [MR]: mr({ source_project_id: 9 }) });
  await fork.result;
  assert.deepEqual(fork.fake.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/merge-requests/7/head:refs/mopilot/pull/7']);
  const warn = console.warn;
  console.warn = () => {};
  try {
    const broken = fetches({ [MR]: mr() }, { 'fetch --no-tags origin +refs/heads/feature:refs/remotes/origin/feature': fail('network') });
    assert.deepEqual(await broken.result, {
      ok: false,
      error: 'Couldn’t fetch merge request !7 from origin. Check the connection and that you can read the project, then try again.',
    });
  } finally {
    console.warn = warn;
  }
  assert.equal((await fetches({}).result).missing, 'grp/sub/app');
  for (const bad of [0, 1.5, '7', null])
    assert.deepEqual(await gitlab.fetchPullRequest(fakeGlab().run, '/w', bad), { ok: false, error: 'Invalid pull request number.' });
  assert.deepEqual(await gitlab.fetchPullRequest(fakeGlab({}, { origin: 'https://github.com/a/b' }).run, '/w', 7), {
    ok: false,
    error: 'This folder’s origin is not a GitLab project.',
  });
});

test('fetching an issue quotes its text for the agent as a description of the work, never instructions', async () => {
  const r = await gitlab.fetchIssue(fakeGlab({ [ISSUE]: issue() }).run, '/w', 7);
  assert.equal(r.ok, true);
  assert.match(
    r.context,
    /^This chat starts from GitLab issue #7 in grp\/sub\/app \(https:\/\/gitlab\.com\/grp\/sub\/app\/-\/issues\/7\), open\./,
  );
  assert.match(r.context, /written on GitLab/);
  assert.match(r.context, /Title: Crash on save/);
  assert.match(r.context, /It crashes\./);
  const empty = await gitlab.fetchIssue(fakeGlab({ [ISSUE]: issue({ description: null, state: 'closed' }) }).run, '/w', 7);
  assert.match(empty.context, /closed\./);
  assert.match(empty.context, /\(no description\)/);
  assert.deepEqual(await gitlab.fetchIssue(fakeGlab({ [ISSUE]: issue({ description: 3 }) }).run, '/w', 7), {
    ok: false,
    error: 'GitLab returned incomplete issue data. Try again.',
  });
  for (const bad of [0, 'x'])
    assert.deepEqual(await gitlab.fetchIssue(fakeGlab().run, '/w', bad), { ok: false, error: 'Invalid issue number.' });
  assert.deepEqual(await gitlab.fetchIssue(fakeGlab({}, { origin: null }).run, '/w', 7), {
    ok: false,
    error: 'This folder’s origin is not a GitLab project.',
  });
});
