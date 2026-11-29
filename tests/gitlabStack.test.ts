// The GitLab provider's stacking through a fake glab: open parents in the same project without forks or cycles, and serialized, re-validated target-branch changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGlab, fail, mr, page, PROJECT, URL } from './support/fakeGlab.ts';

const require = createRequire(import.meta.url);
const { createStacker } = require('../electron/platform/codeHost/gitlab/stack.cjs');

const at = (iid: number) => `https://gitlab.com/grp/sub/app/-/merge_requests/${iid}`;
const open = (iid: number, source: string, target: string, extra: Record<string, unknown> = {}) =>
  mr({ iid, web_url: at(iid), source_branch: source, target_branch: target, ...extra });
const MR = `${PROJECT}/merge_requests/7`;
const LIST = page(`${PROJECT}/merge_requests?state=opened`);
const OPEN = [
  open(7, 'feature', 'main'),
  open(5, 'parent', 'main'),
  open(4, 'fork-branch', 'main', { source_project_id: 9 }),
  open(3, 'grandchild', 'feature'),
];
const always = () => true;

test('candidates are the project’s other open merge requests, without forks or ones that would make a cycle', async () => {
  const fake = fakeGlab({ [MR]: OPEN[0], [LIST]: OPEN });
  const { candidates } = createStacker(fake.run);
  const { pr, parents } = await candidates('/w', URL, always);
  assert.equal(pr.url, URL);
  assert.deepEqual(
    parents.map((p: any) => p.url),
    [at(5)],
  );
});

test('a forked merge request can stack on any open one of the project: no branch of the project is its own', async () => {
  const forked = open(7, 'feature', 'main', { source_project_id: 9 });
  const fake = fakeGlab({ [MR]: forked, [LIST]: [forked, ...OPEN.slice(1)] });
  const { parents } = await createStacker(fake.run).candidates('/w', URL, always);
  assert.deepEqual(
    parents.map((p: any) => p.url),
    [at(5), at(3)],
  );
});

test('candidates refuse a closed merge request, another link, an inconsistent list and a retired read', async () => {
  const stacker = (routes: Record<string, unknown>) => createStacker(fakeGlab({ [MR]: OPEN[0], [LIST]: OPEN, ...routes }).run);
  await assert.rejects(stacker({}).candidates('/w', 'https://github.com/o/r/pull/1', always), {
    message: 'Enter a GitLab merge request URL.',
  });
  await assert.rejects(stacker({ [MR]: open(7, 'feature', 'main', { state: 'merged' }) }).candidates('/w', URL, always), {
    message: 'Only an open pull request can be stacked.',
  });
  // GitLab answering another number for this one is incomplete data
  await assert.rejects(stacker({ [MR]: open(8, 'feature', 'main') }).candidates('/w', URL, always));
  await assert.rejects(stacker({ [LIST]: [OPEN[1], OPEN[1]] }).candidates('/w', URL, always), {
    message: 'GitLab returned an inconsistent stack. Retry to reload.',
  });
  await assert.rejects(stacker({ [LIST]: [open(5, 'parent', 'main', { state: 'closed' })] }).candidates('/w', URL, always), {
    message: 'GitLab returned an inconsistent stack. Retry to reload.',
  });
  let live = true;
  const fake = fakeGlab({
    [MR]: () => {
      live = false;
      return OPEN[0];
    },
  });
  await assert.rejects(
    createStacker(fake.run).candidates('/w', URL, () => live),
    {
      message: 'The chat or tracked pull request changed. Reopen the stack picker.',
    },
  );
  await assert.rejects(
    stacker({}).candidates('/w', URL, () => false),
    { message: 'The chat or tracked pull request changed. Reopen the stack picker.' },
  );
});

test('stacking re-reads the stack and changes the target branch to the parent’s source, one edit at a time', async () => {
  const fake = fakeGlab({ [MR]: OPEN[0], [LIST]: OPEN, [`PUT ${MR}`]: {} });
  const { stack } = createStacker(fake.run);
  await Promise.all([stack('/w', URL, at(5), always), stack('/w', URL, at(5), always)]);
  const writes = fake.glab().filter((a) => a.includes('PUT'));
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0].slice(4), ['--method', 'PUT', '--raw-field', 'target_branch=parent']);
  // already on that base: nothing to write
  const same = fakeGlab({ [MR]: open(7, 'feature', 'parent'), [LIST]: OPEN });
  await createStacker(same.run).stack('/w', URL, at(5), always);
  assert.ok(!same.glab().some((a) => a.includes('PUT')));
});

test('stacking refuses another project, itself, an unsafe parent and a failed write, and a failure does not block the next edit', async () => {
  const fake = fakeGlab({ [MR]: OPEN[0], [LIST]: OPEN, [`PUT ${MR}`]: fail('glab: 403 Forbidden (HTTP 403)') });
  const { stack } = createStacker(fake.run);
  const another = 'Choose another pull request in the same repository.';
  for (const parent of [
    URL,
    'https://gitlab.com/grp/other/-/merge_requests/5',
    'https://gitlab.example.com/grp/sub/app/-/merge_requests/5',
    'x',
  ])
    await assert.rejects(stack('/w', URL, parent, always), { message: another }, parent);
  await assert.rejects(stack('/w', 'nope', at(5), always), { message: another });
  await assert.rejects(stack('/w', URL, at(3), always), {
    message: 'That PR is closed, comes from a fork, or would create a stack cycle. Choose another PR.',
  });
  await assert.rejects(stack('/w', URL, at(5), always), { message: 'glab: 403 Forbidden (HTTP 403)' });
});
