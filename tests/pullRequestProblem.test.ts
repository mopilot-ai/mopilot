// What the window says about a GitHub CLI call that failed (src/lib/ghSaid.ts), and useLocalSummaryRepo's pullRequestProblem: why the branch's pull
// request could not be read, and what to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

const { pullRequestProblem } = await import('../src/components/panels/useLocalSummaryRepo.ts');
const { ghSaid, withoutGh } = await import('../src/lib/ghSaid.ts');

// gh's whole answer in a GitLab project: it names `gh auth login` too, for a GitHub host of a company's own
const NOT_GITHUB =
  'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`';

test('each cause of a failed gh read is named with its fix', () => {
  const cases: [string, RegExp][] = [
    [NOT_GITHUB, /no GitHub remote\. For GitHub Enterprise, run `gh auth login`/],
    ['no git remotes found', /^This repository has no GitHub remote\.$/],
    ['no git remotes found', /no GitHub remote/],
    ['To get started with GitHub CLI, please run:  gh auth login', /isn’t signed in.*gh auth login/],
    ['spawn gh ENOENT', /isn’t installed/],
    ['gh: ENOENT', /isn’t installed/],
    ['HTTP 429: rate limit exceeded', /limiting requests/],
    ['connect ETIMEDOUT', /^GitHub did not answer\.$/],
  ];
  for (const [said, shown] of cases) assert.match(pullRequestProblem(said), shown, said);
});

test('a failed gh call says what to do, else its own first line, and tells a person without gh from a failure', () => {
  // as main's run answers it: with no gh to run there is a code, and nothing said
  const cases: [{ stderr: string; code: number | string }, string, boolean][] = [
    [{ stderr: '', code: 'ENOENT' }, 'GitHub CLI isn’t installed. Install it, then run `gh auth login`.', true],
    [
      { stderr: 'To get started with GitHub CLI, please run:  gh auth login', code: 4 },
      'GitHub CLI isn’t signed in. Run `gh auth login` in a terminal.',
      true,
    ],
    [
      { stderr: NOT_GITHUB, code: 1 },
      'This repository has no GitHub remote. For GitHub Enterprise, run `gh auth login` for its server.',
      false,
    ],
    [{ stderr: 'HTTP 401: Bad credentials', code: 1 }, 'GitHub CLI isn’t signed in. Run `gh auth login` in a terminal.', false],
    [{ stderr: 'HTTP 429', code: 1 }, 'GitHub is limiting requests. Try again in a few minutes.', false],
    [{ stderr: 'GraphQL: odd\nmore', code: 1 }, 'GraphQL: odd', false],
    [{ stderr: '', code: 1 }, 'GitHub did not answer.', false],
  ];
  for (const [r, said, without] of cases) {
    const answer = { ok: false, stdout: '', ...r };
    assert.deepEqual([ghSaid(answer), withoutGh(answer)], [said, without], r.stderr);
  }
});
