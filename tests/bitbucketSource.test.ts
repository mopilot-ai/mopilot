// Starting a chat from a Bitbucket Cloud pull request or issue through a fake Bitbucket API: which one a reference names, fetching the head of an own or forked pull request, an issue's text quoted for the agent, and every refusal said plainly.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeBitbucket, connectAccount, pr, status, unreachable, fail, REPO } from './support/fakeBitbucket.ts';

const require = createRequire(import.meta.url);
const { findStartSource, fetchPullRequest, fetchIssue } = require('../electron/platform/codeHost/bitbucket/source.cjs');

const issue = (extra: Record<string, unknown> = {}) => ({
  id: 7,
  title: 'Fix the\nlogin',
  state: 'open',
  content: { raw: 'Steps <!-- hidden -->' },
  links: { html: { href: 'https://bitbucket.org/acme/app/issues/7' } },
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
  url: 'https://bitbucket.org/acme/app/pull-requests/7',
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
  const f = fakeBitbucket(routes, o);
  restore = f.restore;
  return f;
};

test('#12 is the pull request, else the issue; a link names its kind, repository and host', async () => {
  const f = fake({ [`${REPO}/pullrequests/7`]: pr(), [`${REPO}/issues/8`]: issue({ id: 8 }) });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7)), FOUND);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8)), {
    ok: true,
    kind: 'issue',
    number: 8,
    title: 'Fix the login',
    url: 'https://bitbucket.org/acme/app/issues/7',
    state: 'OPEN',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9)), { ok: false, error: 'acme/app has no pull request or issue #9.' });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9, 'pull')), {
    ok: false,
    error: 'acme/app has no pull request #9.',
    missing: 'acme/app',
  });
  assert.equal((await findStartSource(f.run, '/w', ref(8, 'issue', { repo: 'acme/app', host: 'bitbucket.org' }))).kind, 'issue');
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8, 'issue', { repo: 'acme/other' })), {
    ok: false,
    error: 'That issue is in acme/other, not in acme/app.',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8, 'pull', { host: 'github.com' })), {
    ok: false,
    error: 'That pull request is on github.com, not on bitbucket.org.',
  });
  assert.deepEqual(await findStartSource(fake({}, { origin: 'git@gitlab.com:a/b.git' }).run, '/w', ref(1)), {
    ok: false,
    error: 'This folder’s origin is not a Bitbucket Cloud repository.',
  });
  // a lookup failure other than "none" is not taken for one
  assert.deepEqual(await findStartSource(fake({ [`${REPO}/pullrequests/7`]: status(500, 'down') }).run, '/w', ref(7)), {
    ok: false,
    error: 'Bitbucket couldn’t look up #7. Try again.',
  });
  assert.equal(
    (await findStartSource(fake({ [`${REPO}/issues/7`]: status(500) }).run, '/w', ref(7))).error,
    'Bitbucket couldn’t look up #7. Try again.',
  );
});

test('lookups say what the token, the connection or Bitbucket’s answer got wrong', async () => {
  assert.deepEqual(await findStartSource(fake({ [`${REPO}/pullrequests/7`]: status(403) }).run, '/w', ref(7, 'pull')), {
    ok: false,
    error: 'The saved Bitbucket token can’t read acme/app. Connect an account that can in Settings → Connectors.',
  });
  assert.equal(
    (await findStartSource(fake({ [`${REPO}/pullrequests/7`]: status(401) }).run, '/w', ref(7, 'pull'))).error,
    'Bitbucket refused the saved token: it was revoked, expired or lacks a scope. Connect Bitbucket again in Settings → Connectors.',
  );
  assert.equal(
    (await findStartSource(fake({ [`${REPO}/pullrequests/7`]: unreachable }).run, '/w', ref(7, 'pull'))).error,
    'Bitbucket did not answer. Check the connection, then try again.',
  );
  const none = fake();
  connectAccount(null);
  assert.match((await findStartSource(none.run, '/w', ref(7, 'pull'))).error, /isn’t connected/);
  for (const bad of [{ id: 8 }, pr({ title: '' }), pr({ source: { ...pr().source, branch: { name: '-x' } } })])
    assert.deepEqual(await findStartSource(fake({ [`${REPO}/pullrequests/7`]: bad }).run, '/w', ref(7, 'pull')), {
      ok: false,
      error: 'Bitbucket returned incomplete pull request data. Try again.',
    });
  for (const bad of [
    null,
    issue({ id: 8 }),
    issue({ state: 'odd' }),
    issue({ links: { html: { href: 'https://evil.example/x' } } }),
    issue({ links: null }),
  ])
    assert.deepEqual(await findStartSource(fake({ [`${REPO}/issues/7`]: bad }).run, '/w', ref(7, 'issue')), {
      ok: false,
      error: 'Bitbucket returned incomplete data. Try again.',
    });
  const f = fake({ [`${REPO}/issues/7`]: issue({ content: { raw: 5 } }) });
  assert.equal((await fetchIssue(f.run, '/w', 7)).error, 'Bitbucket returned incomplete data. Try again.');
});

test('fetch brings an own open branch into its remote-tracking ref, any other from where it comes into the copy ref', async () => {
  const own = fake({ [`${REPO}/pullrequests/7`]: pr() });
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 7), FOUND);
  assert.deepEqual(own.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/heads/feature:refs/remotes/origin/feature']);
  const forked = pr({ source: { ...pr().source, repository: { full_name: 'Someone/Fork' } } });
  const fork = fake({ [`${REPO}/pullrequests/7`]: forked });
  const answer = await fetchPullRequest(fork.run, '/w', 7);
  assert.deepEqual([answer.fork, answer.own, answer.checkout], [true, false, 'pr/7']);
  assert.deepEqual(fork.calls.at(-1)![1], [
    'fetch',
    '--no-tags',
    'https://bitbucket.org/someone/fork.git',
    '+refs/heads/feature:refs/mopilot/pull/7',
  ]);
  const closed = fake({ [`${REPO}/pullrequests/7`]: pr({ state: 'MERGED' }) });
  assert.equal((await fetchPullRequest(closed.run, '/w', 7)).checkout, 'pr/7');
  assert.deepEqual(closed.calls.at(-1)![1], [
    'fetch',
    '--no-tags',
    'https://bitbucket.org/acme/app.git',
    '+refs/heads/feature:refs/mopilot/pull/7',
  ]);
  const gone = fake({ [`${REPO}/pullrequests/7`]: pr({ source: { ...pr().source, repository: null } }) });
  assert.deepEqual(await fetchPullRequest(gone.run, '/w', 7), {
    ok: false,
    error: 'The repository pull request #7 came from is gone, so its commits can’t be fetched.',
  });
  const failed = fake(
    { [`${REPO}/pullrequests/7`]: pr() },
    { git: { 'fetch --no-tags origin +refs/heads/feature:refs/remotes/origin/feature': fail('fatal') } },
  );
  assert.match((await fetchPullRequest(failed.run, '/w', 7)).error, /^Couldn’t fetch pull request #7’s branch feature\./);
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 0), { ok: false, error: 'Invalid pull request number.' });
  assert.equal((await fetchPullRequest(fake().run, '/w', 7)).missing, 'acme/app');
  assert.equal(
    (await fetchPullRequest(fake({}, { origin: null }).run, '/w', 7)).error,
    'This folder’s origin is not a Bitbucket Cloud repository.',
  );
});

test('an issue found again when the chat starts carries its text quoted for the agent', async () => {
  const f = fake({ [`${REPO}/issues/7`]: issue({ state: 'resolved' }) });
  const found = await fetchIssue(f.run, '/w', 7);
  assert.equal(found.state, 'CLOSED');
  assert.match(
    found.context,
    /^This chat starts from Bitbucket issue #7 in acme\/app \(https:\/\/bitbucket\.org\/acme\/app\/issues\/7\), closed\./,
  );
  assert.match(found.context, /Fix the login/);
  assert.equal((await fetchIssue(fake({ [`${REPO}/issues/7`]: issue({ content: null }) }).run, '/w', 7)).ok, true);
  assert.deepEqual(await fetchIssue(f.run, '/w', -1), { ok: false, error: 'Invalid issue number.' });
  assert.equal(
    (await fetchIssue(fake({}, { origin: null }).run, '/w', 7)).error,
    'This folder’s origin is not a Bitbucket Cloud repository.',
  );
});
