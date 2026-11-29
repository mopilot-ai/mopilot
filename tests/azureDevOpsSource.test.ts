// Starting a chat from an Azure DevOps pull request or work item through a fake Azure DevOps API: !12 and #12 in their own series, fetching an own, forked or closed pull request's head, a work item's text quoted for the agent, and every refusal said plainly.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeAzure, connectOrg, pr, status, unreachable, fail, REPO } from './support/fakeAzureDevOps.ts';

const require = createRequire(import.meta.url);
const { findStartSource, fetchPullRequest, fetchIssue } = require('../electron/platform/codeHost/azureDevOps/source.cjs');

const ITEM = 'my%20project/_apis/wit/workitems/8';
const item = (fields: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  id: 8,
  fields: { 'System.Title': 'Fix the\nlogin', 'System.State': 'Active', 'System.Description': '<p>Steps</p>', ...fields },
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
  url: 'https://dev.azure.com/contoso/my%20project/_git/web/pullrequest/7',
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
  const f = fakeAzure(routes, o);
  restore = f.restore;
  return f;
};

test('!12 is the pull request; #12 is the work item, else the pull request; a link names its kind and place', async () => {
  const f = fake({ [`${REPO}/pullrequests/7`]: pr(), [ITEM]: item() });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7, 'pull')), FOUND);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7)), FOUND);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8)), {
    ok: true,
    kind: 'issue',
    number: 8,
    title: 'Fix the login',
    url: 'https://dev.azure.com/contoso/my%20project/_workitems/edit/8',
    state: 'OPEN',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9)), {
    ok: false,
    error: 'contoso/my%20project/web has no work item or pull request #9.',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(9, 'pull')), {
    ok: false,
    error: 'contoso/my%20project/web has no pull request !9.',
    missing: 'contoso/my%20project/web',
  });
  assert.equal((await findStartSource(f.run, '/w', ref(9, 'issue'))).error, 'contoso/my%20project has no work item #9.');
  assert.equal((await findStartSource(f.run, '/w', ref(7, 'pull', { host: 'dev.azure.com', repo: 'contoso/my%20project/web' }))).ok, true);
  assert.equal((await findStartSource(f.run, '/w', ref(8, 'issue', { host: 'dev.azure.com', repo: 'contoso/my%20project' }))).ok, true);
  assert.deepEqual(await findStartSource(f.run, '/w', ref(7, 'pull', { repo: 'contoso/other/web' })), {
    ok: false,
    error: 'That pull request is in contoso/other/web, not in contoso/my%20project/web.',
  });
  assert.deepEqual(await findStartSource(f.run, '/w', ref(8, 'issue', { host: 'github.com' })), {
    ok: false,
    error: 'That work item is on github.com, not on Azure DevOps.',
  });
  assert.deepEqual(await findStartSource(fake({}, { origin: 'git@gitlab.com:a/b.git' }).run, '/w', ref(1)), {
    ok: false,
    error: 'This folder’s origin is not an Azure DevOps repository.',
  });
  // a failure that is not "none" is said as it is
  assert.equal(
    (await findStartSource(fake({ [ITEM]: item(), [`${REPO}/pullrequests/8`]: status(500) }).run, '/w', ref(8, 'pull'))).error,
    'Azure DevOps couldn’t look up !8. Try again.',
  );
  assert.equal(
    (await findStartSource(fake({ [`${REPO}/pullrequests/9`]: status(500) }).run, '/w', ref(9))).error,
    'Azure DevOps couldn’t look up !9. Try again.',
  );
});

test('lookups say what the token, the connection or the service got wrong', async () => {
  const lookup = async (answer: unknown) =>
    (await findStartSource(fake({ [`${REPO}/pullrequests/7`]: answer }).run, '/w', ref(7, 'pull'))).error;
  assert.equal(
    await lookup(status(403)),
    'The token saved for contoso can’t read contoso/my%20project/web. Connect an account that can in Settings → Connectors.',
  );
  assert.match(await lookup(status(401)), /^Azure DevOps refused the token saved for contoso/);
  assert.equal(await lookup(unreachable), 'Azure DevOps did not answer. Check the connection, then try again.');
  const none = fake();
  connectOrg(null);
  assert.match((await findStartSource(none.run, '/w', ref(7, 'pull'))).error, /isn’t connected for contoso/);
  for (const bad of [{ pullRequestId: 7 }, pr({ pullRequestId: 8 }), pr({ sourceRefName: 'refs/heads/-x' })])
    assert.equal(await lookup(bad), 'Azure DevOps returned incomplete pull request data. Try again.');
  for (const bad of [null, item({}, { id: 9 }), item({ 'System.Title': 5 }), item({ 'System.State': null }), { id: 8 }])
    assert.deepEqual(await findStartSource(fake({ [ITEM]: bad }).run, '/w', ref(8, 'issue')), {
      ok: false,
      error: 'Azure DevOps returned incomplete data. Try again.',
    });
  assert.equal(
    (await fetchIssue(fake({ [ITEM]: item({ 'System.Description': 5 }) }).run, '/w', 8)).error,
    'Azure DevOps returned incomplete data. Try again.',
  );
});

test('fetch brings an own active branch into its remote-tracking ref, a fork’s from the fork and a closed one’s into the copy ref', async () => {
  const own = fake({ [`${REPO}/pullrequests/7`]: pr() });
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 7), FOUND);
  assert.deepEqual(own.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/heads/feature:refs/remotes/origin/feature']);
  const fork = fake({
    [`${REPO}/pullrequests/7`]: pr({
      forkSource: { repository: { remoteUrl: 'https://contoso@dev.azure.com/contoso/my%20project/_git/web-fork' } },
    }),
  });
  const answer = await fetchPullRequest(fork.run, '/w', 7);
  assert.deepEqual([answer.fork, answer.own, answer.checkout, 'from' in answer], [true, false, 'pr/7', false]);
  assert.deepEqual(fork.calls.at(-1)![1], [
    'fetch',
    '--no-tags',
    'https://contoso@dev.azure.com/contoso/my%20project/_git/web-fork',
    '+refs/heads/feature:refs/mopilot/pull/7',
  ]);
  const elsewhere = fake({ [`${REPO}/pullrequests/7`]: pr({ forkSource: { repository: { remoteUrl: 'https://evil.example/x' } } }) });
  assert.equal(
    (await fetchPullRequest(elsewhere.run, '/w', 7)).error,
    'The fork pull request !7 came from can’t be fetched: Azure DevOps did not say where it is.',
  );
  const closed = fake({ [`${REPO}/pullrequests/7`]: pr({ status: 'completed' }) });
  assert.equal((await fetchPullRequest(closed.run, '/w', 7)).checkout, 'pr/7');
  assert.deepEqual(closed.calls.at(-1)![1], ['fetch', '--no-tags', 'origin', '+refs/heads/feature:refs/mopilot/pull/7']);
  const failed = fake(
    { [`${REPO}/pullrequests/7`]: pr() },
    { git: { 'fetch --no-tags origin +refs/heads/feature:refs/remotes/origin/feature': fail('fatal') } },
  );
  assert.match((await fetchPullRequest(failed.run, '/w', 7)).error, /^Couldn’t fetch pull request !7’s branch feature\./);
  assert.deepEqual(await fetchPullRequest(own.run, '/w', 0), { ok: false, error: 'Invalid pull request number.' });
  assert.equal((await fetchPullRequest(fake().run, '/w', 7)).missing, 'contoso/my%20project/web');
  assert.equal(
    (await fetchPullRequest(fake({}, { origin: null }).run, '/w', 7)).error,
    'This folder’s origin is not an Azure DevOps repository.',
  );
});

test('a work item found again when the chat starts carries its text quoted for the agent', async () => {
  const found = await fetchIssue(fake({ [ITEM]: item({ 'System.State': 'Done' }) }).run, '/w', 8);
  assert.equal(found.state, 'CLOSED');
  assert.match(
    found.context,
    /^This chat starts from Azure DevOps work item #8 in contoso\/my%20project \(https:\/\/dev\.azure\.com\/contoso\/my%20project\/_workitems\/edit\/8\), done\./,
  );
  assert.match(found.context, /Fix the login/);
  assert.equal((await fetchIssue(fake({ [ITEM]: item({ 'System.Description': undefined }) }).run, '/w', 8)).ok, true);
  assert.deepEqual(await fetchIssue(fake().run, '/w', 1.5), { ok: false, error: 'Invalid issue number.' });
  assert.equal(
    (await fetchIssue(fake({}, { origin: null }).run, '/w', 8)).error,
    'This folder’s origin is not an Azure DevOps repository.',
  );
});
