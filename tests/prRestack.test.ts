// Restacking a pull request whose parent merged (electron/platform/prStack.cjs restack): its base moves onto the base that parent merged into, only if it is still stacked on the merged parent the user's menu named, and only the base changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrStacker } from '../electron/platform/prStack.cjs';

const url = 'https://github.com/org/repo/pull/1';
const PARENT = 'https://github.com/org/repo/pull/2';
const child = (extra = {}) => ({
  url,
  title: 'Child',
  state: 'OPEN',
  headRefName: 'child',
  baseRefName: 'parent',
  isCrossRepository: false,
  ...extra,
});
const parent = (extra = {}) => ({
  url: PARENT,
  title: 'Parent',
  state: 'MERGED',
  headRefName: 'parent',
  baseRefName: 'main',
  isCrossRepository: false,
  ...extra,
});
const ok = { raw: { ok: true, stdout: '', stderr: '' } };
function fixture(responses: any[]) {
  const calls: string[][] = [];
  let current = true;
  const api = createPrStacker(async (_cmd: string, args: string[]) => {
    calls.push(args);
    const r = responses.shift();
    return r?.raw ?? { ok: true, stdout: JSON.stringify(r), stderr: '' };
  });
  return { calls, restack: (link = url, p = PARENT) => api.restack('/w', link, p, () => current), retire: () => (current = false) };
}

test('a PR still on the merged parent the menu named moves onto the branch that parent merged into', async () => {
  const f = fixture([child(), [parent()], ok]);
  assert.deepEqual(await f.restack(), { base: 'main', parent: PARENT });
  assert.deepEqual(f.calls[1].slice(0, 8), ['pr', 'list', '--repo', 'org/repo', '--state', 'all', '--head', 'parent']);
  assert.deepEqual(f.calls[2], ['pr', 'edit', url, '--base', 'main']);
});

test('nothing changes unless the PR is still on exactly that merged parent', async () => {
  for (const [responses, why] of [
    // moved since (a second click, or an unstacked PR): its base's PR is another one
    [
      [
        child({ baseRefName: 'main' }),
        [parent({ url: 'https://github.com/org/repo/pull/7', headRefName: 'main', baseRefName: 'release' })],
      ],
      /no longer stacked on that merged one/,
    ],
    // the branch was reused: its open PR is the parent now, not the merged one
    [[child(), [parent({ url: 'https://github.com/org/repo/pull/20', state: 'OPEN' }), parent()]], /no longer stacked/],
    [[child(), []], /no longer stacked/],
    [[child(), [parent({ isCrossRepository: true })]], /no longer stacked/],
    [[child(), [parent({ state: 'CLOSED' })]], /no longer stacked/],
    [[child({ state: 'CLOSED' })], /Only an open pull request can be restacked/],
    [[child(), [parent({ baseRefName: 'child' })]], /stack the pull request on itself/],
    [[child(), { not: 'a list' }], /incomplete PR branches/],
    [[child({ url: 'https://github.com/org/repo/pull/3' })], /another pull request/],
  ] as const) {
    const f = fixture([...responses]);
    await assert.rejects(f.restack(), why);
    assert.ok(!f.calls.some((a) => a[1] === 'edit'), 'no base was changed');
  }
  await assert.rejects(fixture([]).restack('https://example.com/x'), /GitHub pull request URL/);
  await assert.rejects(fixture([]).restack(url, 'https://github.com/other/repo/pull/2'), /Name the merged pull request/);
  await assert.rejects(fixture([]).restack(url, 'nope'), /Name the merged pull request/);
});

test('a retired chat or PR changes nothing; one restack failing does not stop the next', async () => {
  const f = fixture([child(), [parent()]]);
  const first = f.restack();
  f.retire();
  await assert.rejects(first, /changed/);
  const g = fixture([{ raw: { ok: false, stdout: '', stderr: 'gh: not signed in' } }, child(), [parent()], ok]);
  await assert.rejects(g.restack(), /not signed in/);
  assert.equal((await g.restack()).base, 'main');
});
