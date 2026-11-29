// The Gitea provider's stacking through a fake Gitea API: parent choices in the same repository (never a fork's, a closed one or a cycle), re-read before each serialized base change.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGitea, pr, page, status, REPO, URL, HEAD } from './support/fakeGitea.ts';

const require = createRequire(import.meta.url);
const { createStacker } = require('../electron/platform/codeHost/gitea/stack.cjs');

const OPEN = page(`${REPO}/pulls?state=open`);
const link = (n: number) => `https://codeberg.org/acme/app/pulls/${n}`;
const other = (n: number, head: string, base: string, extra: Record<string, unknown> = {}) =>
  pr({
    number: n,
    html_url: link(n),
    head: { ref: head, sha: HEAD, repo: { full_name: 'acme/app' } },
    base: { ref: base, repo: { full_name: 'acme/app' } },
    ...extra,
  });
const forked = (n: number, head: string) => other(n, head, 'main', { head: { ref: head, sha: HEAD, repo: { full_name: 'x/fork' } } });
let restore = () => {};
afterEach(() => restore());
const fake = (routes: Record<string, unknown> = {}, o = {}) => {
  const f = fakeGitea(
    {
      [`${REPO}/pulls/7`]: pr(),
      [OPEN]: [pr(), other(8, 'parent', 'main'), other(9, 'child', 'feature'), forked(10, 'forked')],
      ...routes,
    },
    o,
  );
  restore = f.restore;
  return f;
};

test('candidates are the repository’s other open pull requests that would not make a cycle, in the picker’s shape', async () => {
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
  // a fork's pull request may stack on any of the repository's own
  const f = fake({
    [`${REPO}/pulls/7`]: forked(7, 'feature'),
    [OPEN]: [forked(7, 'feature'), other(8, 'parent', 'main'), other(9, 'child', 'feature')],
  });
  assert.equal((await createStacker(f.run).candidates('/w', link(7), () => true)).parents.length, 2);
});

test('candidates refuse another host, a closed pull request, an inconsistent list and a changed chat', async () => {
  const s = (f: ReturnType<typeof fake>) => createStacker(f.run);
  await assert.rejects(
    s(fake()).candidates('/w', 'https://github.com/a/b/pull/1', () => true),
    { message: 'Enter a Gitea or Forgejo pull request URL.' },
  );
  await assert.rejects(
    s(fake({}, { origin: 'git@github.com:a/b.git' })).candidates('/w', URL, () => true),
    { message: /not a repository on codeberg\.org/ },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pulls/7`]: other(8, 'x', 'main') })).candidates('/w', URL, () => true),
    {
      message: 'Gitea returned another pull request. Retry to reload.',
    },
  );
  await assert.rejects(
    s(fake({ [`${REPO}/pulls/7`]: pr({ state: 'closed' }) })).candidates('/w', URL, () => true),
    {
      message: 'Only an open pull request can be stacked.',
    },
  );
  for (const list of [[pr(), pr()], [other(8, 'p', 'main', { state: 'closed' })]])
    await assert.rejects(
      s(fake({ [OPEN]: list })).candidates('/w', URL, () => true),
      { message: 'Gitea returned an inconsistent stack. Retry to reload.' },
    );
  await assert.rejects(
    s(fake()).candidates('/w', URL, () => false),
    { message: /changed/ },
  );
});

test('stack moves the base onto the chosen parent’s head, serialized, after a fresh read', async () => {
  const f = fake({ [`PATCH ${REPO}/pulls/7`]: pr() });
  await createStacker(f.run).stack('/w', URL, link(8), () => true);
  assert.deepEqual(f.requests.find((r) => r.method === 'PATCH')!.body, { base: 'parent' });
  const same = fake({ [`${REPO}/pulls/7`]: other(7, 'feature', 'parent', { html_url: URL }) });
  await createStacker(same.run).stack('/w', URL, link(8), () => true);
  assert.ok(!same.paths().some((p) => p.startsWith('PATCH')));
  const s = createStacker(fake().run);
  for (const parent of [URL, 'https://codeberg.org/acme/other/pulls/1', 'https://gitea.com/acme/app/pulls/8'])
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
  const refused = createStacker(fake({ [`PATCH ${REPO}/pulls/7`]: status(403, 'Forbidden') }).run);
  await assert.rejects(
    refused.stack('/w', URL, link(8), () => true),
    { message: 'Forbidden' },
  );
  await assert.rejects(
    refused.stack('/w', URL, link(8), () => true),
    { message: 'Forbidden' },
  );
});
