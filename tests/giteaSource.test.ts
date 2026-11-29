// Starting a chat from a Gitea or Forgejo pull request or issue through a fake Gitea API: one number series for both, fetching an own or forked pull request's head, an issue's text quoted for the agent, and every refusal said plainly.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGitea, connectHost, pr, status, unreachable, fail, REPO, HEAD } from './support/fakeGitea.ts';

const require = createRequire(import.meta.url);
const { findStartSource, fetchPullRequest, fetchIssue } = require('../electron/platform/codeHost/gitea/source.cjs');

const issue = (extra: Record<string, unknown> = {}) => ({
  number: 8,
  title: 'Fix the\nlogin',
  state: 'open',
  body: 'Steps',
  html_url: 'https://codeberg.org/acme/app/issues/8',
  pull_request: null,
  ...extra,
});
const ref = (number: number, kind: 'pull' | 'issue' | null = null, extra: Record<string, unknown> = {}) => ({
  number,
  kind,
  repo: null,
  host: null,
  ...extra,
});
const FOUND = {
  ok: true,
  number: 7,
  title: 'Add the thing',
  url: 'https://codeberg.org/acme/app/pulls/7',
  state: 'OPEN',
  base: 'main',
  head: 'feature',
  fork: false,
  own: true,
  checkout: 'feature',
};
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o = {}) => {
  const f = fakeGitea(routes, o);
  restore = f.restore;
  return f;
};

test('#12 is whichever the repository has, in one series; a link names its kind, repository and host', async () => {
  const f = fake({
    [`${REPO}/pulls/7`]: pr(),
    [`${REPO}/issues/7`]: issue({ number: 7, pull_request: { merged: false } }),
    [`${REPO}/issues/8`]: issue(),
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7)), FOUND);
  // an issue's link to a pull request's number starts from that pull request
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7, 'issue')), FOUND);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8)), {
    ok: true,
    kind: 'issue',
    number: 8,
    title: 'Fix the login',
    url: 'https://codeberg.org/acme/app/issues/8',
    state: 'OPEN',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9)), { ok: false, error: 'acme/app has no pull request or issue #9.' });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9, 'pull')), {
    ok: false,
    error: 'acme/app has no pull request #9.',
    missing: 'acme/app',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9, 'issue')), {
    ok: false,
    error: 'acme/app has no issue #9.',
    missing: 'acme/app',
  });
  assert.equal((await findStartSource(f.run, '/w', ref(7, 'pull', { host: 'codeberg.org', repo: 'acme/app' }))).ok, true);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7, 'pull', { repo: 'acme/other' })), {
    ok: false,
    error: 'That pull request is in acme/other, not in acme/app.',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8, 'issue', { host: 'gitea.com' })), {
    ok: false,
    error: 'That issue is on gitea.com, not on codeberg.org.',
  });
  assert.deepEqual(await findStartSource(fake({}, { origin: 'git@gitlab.com:a/b.git' }).run, '/w', ref(1)), {
    ok: false,
    error: 'This folder’s origin is not a Gitea or Forgejo repository.',
  });
});

test('lookups say what the token, the connection or the server got wrong', async () => {
  const lookup = async (answer: unknown) => (await findStartSource(fake({ [`${REPO}/pulls/7`]: answer }).run, '/w', ref(7, 'pull'))).error;
  assert.equal(
    await lookup(status(403)),
    'The token saved for codeberg.org can’t read acme/app. Connect an account that can in Settings → Connectors.',
  );
  assert.match(await lookup(status(401)), /^codeberg\.org refused the saved token/);
  assert.equal(await lookup(unreachable), 'The Gitea server did not answer. Check the connection, then try again.');
  assert.equal(await lookup(status(500, 'down')), 'Codeberg couldn’t look up #7. Try again.');
  const none = fake();
  connectHost(null);
  assert.match((await findStartSource(none.run, '/w', ref(7, 'pull'))).error, /isn’t connected/);
  for (const bad of [
    { number: 7 },
    pr({ number: 8, html_url: 'https://codeberg.org/acme/app/pulls/8' }),
    pr({ head: { ref: '-x', sha: HEAD, repo: { full_name: 'acme/app' } } }),
  ])
    assert.equal(await lookup(bad), 'Gitea returned incomplete pull request data. Try again.');
  for (const bad of [
    null,
    issue({ number: 9 }),
    issue({ state: 'odd' }),
    issue({ html_url: 'https://evil.example/x' }),
    issue({ title: 5 }),
  ])
    assert.deepEqual(await findStartSource(fake({ [`${REPO}/issues/8`]: bad }).run, '/w', ref(8, 'issue')), {
      ok: false,
      error: 'Gitea returned incomplete data. Try again.',
    });
  assert.equal(
    (await fetchIssue(fake({ [`${REPO}/issues/8`]: issue({ body: 5 }) }).run, '/w', 8)).error,
    'Gitea returned incomplete data. Try again.',
  );
});

test('fetch brings an own open branch into its remote-tracking ref, any other into the copy ref from refs/pull', async () => {
  const own = fake({ [`${REPO}/pulls/7`]: pr() });
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 7), FOUND);
  assert.deepEqual(own.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/heads/feature:refs/remotes/origin/feature']);
  const fork = fake({ [`${REPO}/pulls/7`]: pr({ head: { ref: 'feature', sha: HEAD, repo: { full_name: 'x/fork' } } }) });
  const answer = await fetchPullRequest(fork.run, '/w', 7);
  assert.deepEqual([answer.fork, answer.own, answer.checkout], [true, false, 'pr/7']);
  assert.deepEqual(fork.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/pull/7/head:refs/mopilot/pull/7']);
  const failed = fake(
    { [`${REPO}/pulls/7`]: pr() },
    { git: { 'fetch --no-tags origin +refs/heads/feature:refs/remotes/origin/feature': fail('fatal') } },
  );
  assert.match((await fetchPullRequest(failed.run, '/w', 7)).error, /^Couldn’t fetch pull request #7 from origin\./);
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 0), { ok: false, error: 'Invalid pull request number.' });
  assert.equal((await fetchPullRequest(fake().run, '/w', 7)).missing, 'acme/app');
  assert.equal(
    (await fetchPullRequest(fake({}, { origin: null }).run, '/w', 7)).error,
    'This folder’s origin is not a Gitea or Forgejo repository.',
  );
});

test('an issue found again when the chat starts carries its text quoted for the agent, in its host’s name', async () => {
  const found = await fetchIssue(fake({ [`${REPO}/issues/8`]: issue({ state: 'closed' }) }).run, '/w', 8);
  assert.equal(found.state, 'CLOSED');
  assert.match(
    found.context,
    /^This chat starts from Codeberg issue #8 in acme\/app \(https:\/\/codeberg\.org\/acme\/app\/issues\/8\), closed\./,
  );
  assert.match(found.context, /Fix the login/);
  assert.equal((await fetchIssue(fake({ [`${REPO}/issues/8`]: issue({ body: null }) }).run, '/w', 8)).ok, true);
  assert.deepEqual(await fetchIssue(fake().run, '/w', 1.5), { ok: false, error: 'Invalid issue number.' });
  assert.equal(
    (await fetchIssue(fake({}, { origin: null }).run, '/w', 8)).error,
    'This folder’s origin is not a Gitea or Forgejo repository.',
  );
});
