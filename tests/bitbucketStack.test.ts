// The Bitbucket provider's stacking through a fake Bitbucket API: parent choices in the same repository (never a fork's, a closed one or a cycle), re-read before each serialized destination-branch change.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeBitbucket, pr, values, first, status, REPO, URL } from './support/fakeBitbucket.ts';

const require = createRequire(import.meta.url);
const { createStacker } = require('../electron/platform/codeHost/bitbucket/stack.cjs');

const OPEN = first(`${REPO}/pullrequests?state=OPEN`);
const link = (n: number) => `https://bitbucket.org/acme/app/pull-requests/${n}`;
const other = (n: number, head: string, base: string, extra: Record<string, unknown> = {}) =>
  pr({
    id: n,
    links: { html: { href: link(n) } },
    source: { ...pr().source, branch: { name: head } },
    destination: { ...pr().destination, branch: { name: base } },
    ...extra,
  });
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o = {}) => {
  const f = fakeBitbucket(
    {
      [`${REPO}/pullrequests/7`]: pr(),
      [OPEN]: values([
        pr(),
        other(8, 'parent', 'main'),
        other(9, 'child', 'feature'),
        other(10, 'forked', 'main', { source: { ...pr().source, branch: { name: 'forked' }, repository: { full_name: 'x/fork' } } }),
      ]),
      ...routes,
    },
    o,
  );
  restore = f.restore;
  return f;
};

test('candidates are the repository’s other open pull requests that would not make a cycle, in the picker’s shape', async () => {
  const f = fake();
  const { pr: shown, parents } = await createStacker(f.run).candidates('/w', URL, () => true);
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
  assert.ok(!('short' in parents[0]));
});

test('a fork’s pull request may stack on any of the repository’s own, its branch name taken by none', async () => {
  const forked = pr({ source: { ...pr().source, repository: { full_name: 'x/fork' } } });
  const f = fake({
    [`${REPO}/pullrequests/7`]: forked,
    [OPEN]: values([forked, other(8, 'parent', 'main'), other(9, 'child', 'feature')]),
  });
  const { parents } = await createStacker(f.run).candidates('/w', URL, () => true);
  assert.deepEqual(
    parents.map((p: any) => p.url),
    [link(8), link(9)],
  );
});

test('candidates refuse another host, a closed pull request, an inconsistent list and a changed chat', async () => {
  const s = (f: ReturnType<typeof fake>) => createStacker(f.run);
  await assert.rejects(
    s(fake()).candidates('/w', 'https://github.com/a/b/pull/1', () => true),
    { message: 'Enter a Bitbucket pull request URL.' },
  );
  await assert.rejects(
    s(fake({}, { origin: 'git@github.com:a/b.git' })).candidates('/w', URL, () => true),
    {
      message: 'This chat’s folder is not a Bitbucket Cloud repository. Open the pull request from a folder cloned from there.',
    },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pullrequests/7`]: other(8, 'x', 'main') })).candidates('/w', URL, () => true),
    {
      message: 'Bitbucket returned another pull request. Retry to reload.',
    },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pullrequests/7`]: pr({ state: 'MERGED' }) })).candidates('/w', URL, () => true),
    {
      message: 'Only an open pull request can be stacked.',
    },
  );
  for (const list of [[pr(), pr()], [other(8, 'p', 'main', { state: 'DECLINED' })]])
    await assert.rejects(
      s(fake({ [OPEN]: values(list) })).candidates('/w', URL, () => true),
      {
        message: 'Bitbucket returned an inconsistent stack. Retry to reload.',
      },
    );
  await assert.rejects(
    s(fake()).candidates('/w', URL, () => false),
    { message: /changed/ },
  );
});

test('stack moves the destination branch onto the chosen parent’s head, serialized, after a fresh read', async () => {
  const reviewed = pr({ description: 'Why', reviewers: [{ uuid: '{r1}', display_name: 'R' }, { nope: 1 }] });
  const f = fake({ [`${REPO}/pullrequests/7`]: reviewed, [`PUT ${REPO}/pullrequests/7`]: pr() });
  const stacker = createStacker(f.run);
  await stacker.stack('/w', URL, link(8), () => true);
  const put = f.requests.find((r) => r.method === 'PUT')!;
  // Bitbucket's update clears what it is not sent: the description and reviewers go back as they were
  assert.deepEqual(put.body, {
    title: 'Add the thing',
    description: 'Why',
    reviewers: [{ uuid: '{r1}' }],
    destination: { branch: { name: 'parent' } },
  });
  const bare = fake({ [`PUT ${REPO}/pullrequests/7`]: pr() });
  await createStacker(bare.run).stack('/w', URL, link(8), () => true);
  assert.deepEqual(bare.requests.find((r) => r.method === 'PUT')!.body, {
    title: 'Add the thing',
    description: '',
    reviewers: [],
    destination: { branch: { name: 'parent' } },
  });
  // already on it: nothing to write
  const same = fake({ [`${REPO}/pullrequests/7`]: other(7, 'feature', 'parent', { links: { html: { href: URL } } }) });
  await createStacker(same.run).stack('/w', URL, link(8), () => true);
  assert.ok(!same.paths().some((p) => p.startsWith('PUT')));
  const s = createStacker(fake().run);
  await assert.rejects(
    s.stack('/w', URL, URL, () => true),
    { message: 'Choose another pull request in the same repository.' },
  );
  await assert.rejects(
    s.stack('/w', URL, 'https://bitbucket.org/acme/other/pull-requests/1', () => true),
    {
      message: 'Choose another pull request in the same repository.',
    },
  );
  await assert.rejects(
    s.stack('/w', 'nope', link(8), () => true),
    { message: 'Choose another pull request in the same repository.' },
  );
  await assert.rejects(
    s.stack('/w', URL, link(9), () => true),
    {
      message: 'That PR is closed, comes from a fork, or would create a stack cycle. Choose another PR.',
    },
  );
  // a failed write rejects in Bitbucket's words, and the next edit still runs
  const refused = fake({ [`PUT ${REPO}/pullrequests/7`]: status(403, 'Forbidden') });
  const r = createStacker(refused.run);
  await assert.rejects(
    r.stack('/w', URL, link(8), () => true),
    { message: 'Forbidden' },
  );
  await assert.rejects(
    r.stack('/w', URL, link(8), () => true),
    { message: 'Forbidden' },
  );
});
