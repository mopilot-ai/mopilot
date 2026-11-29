// Azure DevOps pull request identity beside the other hosts': canonical dev.azure.com links (legacy visualstudio.com ones too) without loosening theirs, pull request and work item start references, its words and !mark, Auto-fix's words, and connecting an organization with its token.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  azureDevOpsLink,
  azurePullRequestUrl,
  giteaPullRequestUrl,
  githubPullRequestUrl,
  gitlabMergeRequestUrl,
  pullRequestAccess,
  pullRequestParts,
  pullRequestUrl,
} from '../shared/pullRequest.mjs';
import { startRef } from '../shared/startRef.mjs';
import { prLabel, prNumber } from '../src/components/thread/usePrMonitor.ts';

const require = createRequire(import.meta.url);
const { PrMonitor } = require('../electron/session/prMonitor.cjs');
const { setFetch } = require('../electron/platform/codeHost/rest.cjs');
const { connection } = require('../electron/platform/codeHost/azureDevOps/connect.cjs');
const github = require('../electron/platform/codeHost/providers/github.cjs');

const CANONICAL = 'https://dev.azure.com/contoso/my%20project/_git/web%20app/pullrequest/12';
let restore = () => {};
afterEach(() => restore());

test('an Azure DevOps pull request’s link is canonical on dev.azure.com, from a legacy host too; anything else is not one', () => {
  for (const link of [
    'https://dev.azure.com/Contoso/My%20Project/_git/Web%20App/pullrequest/12',
    'https://dev.azure.com/contoso/my%20project/_git/web%20app/pullrequest/12/?_a=files',
    'https://contoso.visualstudio.com/My%20Project/_git/Web%20App/pullrequest/12',
    'https://contoso.visualstudio.com/DefaultCollection/My%20Project/_git/Web%20App/pullrequest/12',
  ]) {
    assert.equal(azurePullRequestUrl(link), CANONICAL, link);
    assert.equal(pullRequestUrl(link), CANONICAL, link);
    assert.equal(githubPullRequestUrl(link), null, link);
    assert.equal(gitlabMergeRequestUrl(link), null, link);
    assert.equal(giteaPullRequestUrl(link), null, link);
  }
  for (const not of [
    'http://dev.azure.com/c/p/_git/r/pullrequest/1',
    'https://me@dev.azure.com/c/p/_git/r/pullrequest/1',
    'https://dev.azure.com/c/p/_git/r/pullrequest/0',
    'https://dev.azure.com/c/p/_git/r/pullrequests',
    'https://dev.azure.com/p/_git/r/pullrequest/1',
    'https://dev.azure.com/c/p/_workitems/edit/5',
    'https://evil.com/c/p/_git/r/pullrequest/1',
    'https://-bad.visualstudio.com/p/_git/r/pullrequest/1',
    null,
  ])
    assert.equal(azurePullRequestUrl(not), null, String(not));
  assert.deepEqual(azureDevOpsLink('https://dev.azure.com/c/P/_workitems/edit/5'), {
    org: 'c',
    project: 'p',
    repo: null,
    kind: 'issue',
    number: 5,
    written: 'c/P',
  });
});

test('its words: Azure DevOps, !12, the repository as the link writes it, and a token from Settings', () => {
  assert.deepEqual(pullRequestParts('https://dev.azure.com/Contoso/My%20Project/_git/Web/pullrequest/12'), {
    host: 'dev.azure.com',
    hostName: 'Azure DevOps',
    repo: 'Contoso/My Project/Web',
    number: 12,
    mark: '!',
  });
  assert.deepEqual(pullRequestAccess(CANONICAL), {
    name: 'Azure DevOps',
    cli: null,
    signIn: 'Requires an Azure DevOps token (Settings → Connectors)',
  });
  assert.equal(prNumber(CANONICAL), '12');
  assert.equal(prLabel(CANONICAL), '!12');
});

test('a pull request’s or work item’s link starts a chat from it; GitHub refuses it by name', async () => {
  assert.deepEqual(startRef('https://dev.azure.com/Contoso/P/_git/R/pullrequest/12?_a=overview'), {
    number: 12,
    repo: 'contoso/p/r',
    kind: 'pull',
    host: 'dev.azure.com',
  });
  assert.deepEqual(startRef('https://contoso.visualstudio.com/P/_workitems/edit/5#x'), {
    number: 5,
    repo: 'contoso/p',
    kind: 'issue',
    host: 'dev.azure.com',
  });
  assert.deepEqual(startRef('!12'), { number: 12, repo: null, kind: 'pull', host: null });
  const run = async () => ({ ok: true, stdout: '', stderr: '' });
  assert.deepEqual(await github.findStartSource(run, '/w', startRef(CANONICAL), 'x'), {
    ok: false,
    error: 'That link is on dev.azure.com, not on this folder’s origin.',
  });
});

test('Auto-fix sends the agent to the pull request on Azure DevOps; the monitor binds its link', async () => {
  const texts: string[] = [];
  const monitor = new PrMonitor({
    load: () => [],
    save: () => {},
    exists: () => true,
    scope: () => 'scope',
    read: async () => ({ state: 'OPEN', events: [{ key: 'k', text: 'Failing check: unit' }] }),
    blocked: async () => null,
    deliver: async (_id: string, item: any) => (texts.push(item.text), { started: true }),
    changed: () => {},
  });
  monitor.configure('chat', { url: 'https://contoso.visualstudio.com/My%20Project/_git/Web%20App/pullrequest/12', autoFix: true });
  assert.equal(monitor.snapshot('chat').url, CANONICAL);
  await monitor.refresh('chat');
  assert.match(texts[0], /review threads on Azure DevOps\. /);
  assert.throws(() => monitor.configure('c', { url: 'nope' }), {
    message: 'Enter a GitHub, Bitbucket, Gitea or Azure DevOps pull request or GitLab merge request URL.',
  });
  monitor.dispose?.();
});

test('connecting an organization checks its token with that organization, and keeps it under it', async () => {
  assert.equal(connection.key('contoso'), 'dev.azure.com/contoso');
  for (const bad of ['-x', 'a b', null]) assert.equal(connection.key(bad), null, String(bad));
  const seen: any[] = [];
  const answer = (reply: () => any) => {
    const before = setFetch(async (url: string, init: any) => {
      seen.push({ url, auth: init.headers.Authorization });
      const r = await reply();
      return { ok: r.status < 300, status: r.status, text: async () => r.text ?? '' };
    });
    restore = () => setFetch(before);
  };
  answer(() => ({ status: 200, text: '{"authenticatedUser":{"id":"u-1","providerDisplayName":"Me Myself"}}' }));
  assert.deepEqual(await connection.verify({ host: 'contoso', token: 'pat' }), { ok: true, name: 'Me Myself' });
  assert.deepEqual(seen[0], {
    url: 'https://dev.azure.com/contoso/_apis/connectionData?api-version=7.1-preview.1',
    auth: `Basic ${Buffer.from(':pat').toString('base64')}`,
  });
  answer(() => ({ status: 200, text: '{"authenticatedUser":{"id":"u-1"}}' }));
  assert.equal((await connection.verify({ host: 'contoso', token: 'pat' })).name, null);
  const refused = 'Azure DevOps didn’t accept that token for contoso. Check it, and that it can read this organization.';
  for (const reply of [
    { status: 200, text: '{"authenticatedUser":{"id":"00000000-0000-0000-0000-000000000000"}}' },
    { status: 200, text: '{}' },
    { status: 401 },
    { status: 203, text: '{}' },
  ]) {
    answer(() => reply);
    assert.deepEqual(await connection.verify({ host: 'contoso', token: 'pat' }), { ok: false, error: refused });
  }
  answer(() => ({ status: 404 }));
  assert.deepEqual(await connection.verify({ host: 'contoso', token: 'pat' }), {
    ok: false,
    error: 'Azure DevOps has no organization contoso.',
  });
  answer(() => Promise.reject(new Error('offline')));
  assert.deepEqual(await connection.verify({ host: 'contoso', token: 'pat' }), {
    ok: false,
    error: 'Azure DevOps didn’t answer. Check the connection, then try again.',
  });
});
