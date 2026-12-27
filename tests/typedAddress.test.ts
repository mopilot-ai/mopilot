// What is typed or pasted into a Connect dialog (shared/typedAddress.mjs), reduced to the Jira site, the code host or the organization.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOf, typedHost } from '../shared/typedAddress.mjs';

test('a pasted address gives the host, or the Azure DevOps organization', () => {
  for (const [typed, host] of [
    ['codeberg.org', 'codeberg.org'],
    [' https://codeberg.org/owner/repo?tab=a#b ', 'codeberg.org'],
    ['HTTP://gitea.corp/', 'gitea.corp'],
    ['contoso', 'contoso'],
    ['https://dev.azure.com/contoso', 'contoso'],
    ['dev.azure.com/contoso/project/_git/repo', 'contoso'],
    ['https://contoso@dev.azure.com/contoso/project/_git/repo', 'contoso'],
    ['https://dev.azure.com/', 'dev.azure.com'],
    ['https://contoso.visualstudio.com/DefaultCollection/project/_git/repo', 'contoso'],
    ['contoso.visualstudio.com', 'contoso'],
    ['https://', ''],
    ['', ''],
  ])
    assert.equal(typedHost(typed), host, typed);
});

test('a pasted Jira page gives the site it is on; a bare word, another scheme or an email gives none', () => {
  for (const [typed, site] of [
    ['https://corp.example/jira/secure/Dashboard.jspa', 'https://corp.example/jira'],
    ['corp.example/jira/browse/AB-1', 'https://corp.example/jira'],
    ['https://corp.example/jira/servicedesk/customer/portals', 'https://corp.example/jira'],
    // Jira Cloud on a domain of its own: there /jira is part of the page
    ['https://jira.acme.com/jira/software/projects/AB/boards/1', 'https://jira.acme.com'],
    ['https://jira.acme.com/jira/servicedesk/projects/AB/queues', 'https://jira.acme.com'],
    ['https://jira.acme.com/jira/your-work', 'https://jira.acme.com'],
    ['acme.atlassian.net/jira/software/projects/AB', 'https://acme.atlassian.net'],
    ['https://jira', 'https://jira'],
    ['jira', null],
    ['http://jira.corp', null],
    ['me@acme.com', null],
    ['', null],
    [undefined, null],
  ])
    assert.equal(siteOf(typed), site, String(typed));
});
