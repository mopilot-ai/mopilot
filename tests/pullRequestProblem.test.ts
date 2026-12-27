// useLocalSummaryRepo's pullRequestProblem: why the branch's pull request could not be read, and what to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

const { pullRequestProblem } = await import('../src/components/panels/useLocalSummaryRepo.ts');

test('each cause of a failed gh read is named with its fix', () => {
  const cases: [string, RegExp][] = [
    ['none of the git remotes configured for this repository point to a known GitHub host.', /no GitHub remote/],
    ['no git remotes found', /no GitHub remote/],
    ['To get started with GitHub CLI, please run:  gh auth login', /isn’t signed in.*gh auth login/],
    ['spawn gh ENOENT', /isn’t installed/],
    ['HTTP 429: rate limit exceeded', /limiting requests/],
    ['connect ETIMEDOUT', /^GitHub did not answer\.$/],
  ];
  for (const [said, shown] of cases) assert.match(pullRequestProblem(said), shown, said);
});
