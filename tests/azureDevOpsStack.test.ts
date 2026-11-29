// The Azure DevOps provider's stacking through a fake Azure DevOps API: parent choices in the same repository (never a fork's, a closed one or a cycle), re-read before each serialized target-branch change.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeAzure, pr, list, status, REPO, URL } from './support/fakeAzureDevOps.ts';

const require = createRequire(import.meta.url);
const { createStacker } = require('../electron/platform/codeHost/azureDevOps/stack.cjs');

const OPEN = `${REPO}/pullrequests?searchCriteria.status=active&$top=100&$skip=0`;
const link = (n: number) => `https://dev.azure.com/contoso/my%20project/_git/web/pullrequest/${n}`;
const other = (n: number, head: string, base: string, extra: Record<string, unknown> = {}) =>
  pr({ pullRequestId: n, sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, ...extra });
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o = {}) => {
  const f = fakeAzure(
    {
      [`${REPO}/pullrequests/7`]: pr(),
      [OPEN]: list([
        pr(),
        other(8, 'parent', 'main'),
        other(9, 'child', 'feature'),
        other(10, 'forked', 'main', { forkSource: { repository: {} } }),
      ]),
      ...routes,
    },
    o,
  );
  restore = f.restore;
  return f;
};

test('candidates are the repository’s other active pull requests that would not make a cycle, in the picker’s shape', async () => {
  const { pr: shown, parents } = await createStacker(fake().run).candidates('/w', URL, () => true);
  assert.deepEqual(shown, {
    url: URL,
    number: 7,
    title: 'Add the thing',
    state: 'OPEN',
    headRefName: 'feature',
    baseRefName: 'main',
    isCrossRepository: false,
  });
  assert.deepEqual(
    parents.map((p: any) => p.url),
    [link(8)],
  );
  const forked = pr({ forkSource: { repository: {} } });
  const f = fake({ [`${REPO}/pullrequests/7`]: forked, [OPEN]: list([forked, other(8, 'parent', 'main'), other(9, 'child', 'feature')]) });
  assert.equal((await createStacker(f.run).candidates('/w', URL, () => true)).parents.length, 2);
});

test('candidates refuse another host, a closed pull request, an inconsistent list and a changed chat', async () => {
  const s = (f: ReturnType<typeof fake>) => createStacker(f.run);
  await assert.rejects(
    s(fake()).candidates('/w', 'https://github.com/a/b/pull/1', () => true),
    { message: 'Enter an Azure DevOps pull request URL.' },
  );
  await assert.rejects(
    s(fake({}, { origin: 'git@github.com:a/b.git' })).candidates('/w', URL, () => true),
    { message: /not an Azure DevOps repository of contoso/ },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pullrequests/7`]: other(8, 'x', 'main') })).candidates('/w', URL, () => true),
    {
      message: 'Azure DevOps returned another pull request. Retry to reload.',
    },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pullrequests/7`]: pr({ status: 'completed' }) })).candidates('/w', URL, () => true),
    { message: 'Only an open pull request can be stacked.' },
  );
  for (const l of [[pr(), pr()], [other(8, 'p', 'main', { status: 'abandoned' })]])
    await assert.rejects(
      s(fake({ [OPEN]: list(l) })).candidates('/w', URL, () => true),
      { message: 'Azure DevOps returned an inconsistent stack. Retry to reload.' },
    );
  await assert.rejects(
    s(fake()).candidates('/w', URL, () => false),
    { message: /changed/ },
  );
});

test('stack moves the target branch onto the chosen parent’s head, serialized, after a fresh read', async () => {
  const f = fake({ [`PATCH ${REPO}/pullrequests/7`]: pr() });
  await createStacker(f.run).stack('/w', URL, link(8), () => true);
  assert.deepEqual(f.requests.find((r) => r.method === 'PATCH')!.body, { targetRefName: 'refs/heads/parent' });
  const same = fake({ [`${REPO}/pullrequests/7`]: other(7, 'feature', 'parent') });
  await createStacker(same.run).stack('/w', URL, link(8), () => true);
  assert.ok(!same.paths().some((p) => p.startsWith('PATCH')));
  const s = createStacker(fake().run);
  for (const parent of [URL, 'https://dev.azure.com/contoso/my%20project/_git/other/pullrequest/1'])
    await assert.rejects(
      s.stack('/w', URL, parent, () => true),
      { message: 'Choose another pull request in the same repository.' },
    );
  await assert.rejects(
    s.stack('/w', 'nope', link(8), () => true),
    { message: 'Choose another pull request in the same repository.' },
  );
  await assert.rejects(
    s.stack('/w', URL, link(9), () => true),
    { message: /would create a stack cycle/ },
  );
  const refused = createStacker(fake({ [`PATCH ${REPO}/pullrequests/7`]: status(403, 'TF401027') }).run);
  await assert.rejects(
    refused.stack('/w', URL, link(8), () => true),
    { message: 'TF401027' },
  );
  await assert.rejects(
    refused.stack('/w', URL, link(8), () => true),
    { message: 'TF401027' },
  );
});
