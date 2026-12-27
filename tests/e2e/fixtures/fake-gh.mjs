// A scripted GitHub CLI for e2e: one open pull request (FAKE_GH_PR_URL) with a failing unit-tests check, as `gh pr view`, `gh search prs`, `gh pr diff|checks` and `gh api` return it (a head's commit statuses as FAKE_GH_GATE_STATUS), `pr view` after FAKE_GH_DELAY_MS when set, refused as rate limited while FAKE_GH_RATE_LIMITED names a file that exists, signed out while FAKE_GH_SIGNED_OUT does, `pr view` and `search issues` held while FAKE_GH_HOLD does, `search issues` empty while FAKE_GH_NO_ISSUES names a file that exists; open issues #31 (acme/demo, with a blocking issue) and #44 (acme/web) assigned to the account and a closed #32, as `search issues` and `issue view` return them; every argv is logged to FAKE_GH_LOG.
// Run through the `gh` that fixtures/fakeGh.ts fakeGhBin writes (which sets those variables).
import fs from 'node:fs';

const PR_URL = process.env.FAKE_GH_PR_URL;
const PR = {
  number: 7,
  url: PR_URL,
  title: 'Fix the parser',
  state: 'OPEN',
  isDraft: false,
  headRefOid: 'a1b2c3d4e5f6',
  headRefName: 'fix/parser',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'BLOCKED',
  additions: 3,
  deletions: 1,
  body: 'Parser fix.',
  author: { login: 'octo' },
  repository: { name: 'demo', nameWithOwner: 'acme/demo' },
  updatedAt: '2026-10-19T10:00:00Z',
  // what the pull request page reads besides
  changedFiles: 1,
  files: [{ path: 'parser.js', additions: 3, deletions: 1 }],
  reviewDecision: null,
  latestReviews: [],
  reviewRequests: [],
  comments: [],
  reviews: [],
  reviewThreads: [],
  statusCheckRollup: [
    {
      __typename: 'CheckRun',
      name: 'unit-tests',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      detailsUrl: 'https://github.com/acme/demo/actions/runs/1',
      completedAt: '2026-10-19T10:05:00Z',
    },
  ],
};

const ISSUE = {
  number: 31,
  url: 'https://github.com/acme/demo/issues/31',
  title: 'Parser crashes on empty input',
  state: 'OPEN',
  repository: { name: 'demo', nameWithOwner: 'acme/demo' },
  updatedAt: '2026-10-19T10:00:00Z',
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'parser', color: '0e8a16' },
  ],
  author: { login: 'octo' },
  body: 'Passing **nothing** to `parse()` throws.',
  comments: [
    {
      id: 'ic1',
      author: { login: 'bo' },
      body: 'Seen it too.',
      createdAt: '2026-10-19T11:00:00Z',
    },
  ],
};

// a second repository's issue, for the repository filter, and a closed one a pasted link opens
const ISSUE_WEB = {
  ...ISSUE,
  number: 44,
  url: 'https://github.com/acme/web/issues/44',
  title: 'Docs typo on the pricing page',
  repository: { name: 'web', nameWithOwner: 'acme/web' },
  updatedAt: '2026-10-18T10:00:00Z',
  labels: [{ name: 'docs', color: 'fbca04' }],
  comments: [],
};
const ISSUE_CLOSED = {
  ...ISSUE,
  number: 32,
  url: 'https://github.com/acme/demo/issues/32',
  title: 'Old crash on resize',
  state: 'CLOSED',
  stateReason: 'NOT_PLANNED',
  comments: [],
};
// gh answers a pull request's number to `issue view` too, with the pull request's own link
const ISSUE_PULL = {
  url: 'https://github.com/acme/demo/pull/7',
  title: 'Fix the parser',
};
const ISSUES = { 7: ISSUE_PULL, 31: ISSUE, 32: ISSUE_CLOSED, 44: ISSUE_WEB };

// A single test may supply a changing PR snapshot; the default fixture remains deterministic.
if (process.env.FAKE_GH_STATE_FILE) Object.assign(PR, JSON.parse(fs.readFileSync(process.env.FAKE_GH_STATE_FILE, 'utf8')));

/** What `gh <argv>` prints, or null for "not found" (exit 1). */
function answer(argv) {
  const [cmd, sub, target] = argv;
  if (cmd === 'auth') return 'Logged in to github.com account octo';
  if (cmd === 'api' && sub === 'user') return argv.includes('.login') ? 'octo' : JSON.stringify({ login: 'octo' });
  // a head's merge-gate status (src/session/pullRequestReader.ts gateStatus), when a test sets one
  if (cmd === 'api' && sub === 'graphql' && argv.some((a) => a.includes('reviewThreads')))
    return JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            headRefOid: PR.headRefOid,
            reviewThreads: {
              pageInfo: { hasNextPage: false },
              nodes: PR.reviewThreads,
            },
          },
        },
      },
    });
  // each issue's open blockers and sub-issues, one alias per listed issue (src: electron/platform/codeHost/github/issues.cjs): #31 has a blocker and 1 of 3 sub-issues done
  if (cmd === 'api' && sub === 'graphql' && argv.some((a) => a.includes('blockedBy'))) {
    const data = {};
    for (const a of argv) {
      const found = /^i(\d+)=(\d+)$/.exec(a);
      if (found)
        data[`m${found[1]}`] = {
          issue: {
            blockedBy: { nodes: found[2] === '31' ? [{ state: 'OPEN' }] : [] },
            subIssuesSummary: found[2] === '31' ? { total: 3, completed: 1 } : { total: 0, completed: 0 },
          },
        };
    }
    return JSON.stringify({ data });
  }
  if (cmd === 'api' && /\/commits\/[^/]+\/statuses$/.test(sub ?? '')) return process.env.FAKE_GH_GATE_STATUS ?? 'null';
  // review feedback pages (--paginate --slurp): none
  if (cmd === 'api') return '[[]]';
  if (cmd === 'search' && sub === 'prs') return JSON.stringify(argv.includes('--author=@me') ? [PR] : []);
  const none = process.env.FAKE_GH_NO_ISSUES && fs.existsSync(process.env.FAKE_GH_NO_ISSUES);
  if (cmd === 'search' && sub === 'issues') return JSON.stringify(argv.includes('--assignee=@me') && !none ? [ISSUE, ISSUE_WEB] : []);
  if (cmd === 'issue' && sub === 'view') {
    const found = ISSUES[/(\d+)$/.exec(target ?? '')?.[1]];
    return found ? JSON.stringify(found) : null;
  }
  // the page's actions: a repository allowing squash and rebase, and a review, ready or merge that GitHub accepts (all in the argv log)
  if (cmd === 'api' && sub === 'graphql' && argv.some((x) => x.startsWith('query=mutation'))) return JSON.stringify({ data: {} });
  if (cmd === 'repo' && sub === 'view')
    return JSON.stringify({
      squashMergeAllowed: true,
      mergeCommitAllowed: !!process.env.FAKE_GH_ALL_METHODS,
      rebaseMergeAllowed: true,
      viewerDefaultMergeMethod: 'SQUASH',
      autoMergeAllowed: true,
    });
  // a merged pull request reads back as merged, which is what the page says it from
  const state = process.env.FAKE_GH_STATE_FILE;
  if (cmd === 'pr' && sub === 'merge' && state)
    fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state, 'utf8')), state: 'MERGED' }));
  if (cmd === 'pr' && ['review', 'ready', 'merge'].includes(sub ?? '')) return '';
  if (cmd === 'pr' && sub === 'create') return PR_URL;
  if (cmd === 'pr' && sub === 'diff')
    return 'diff --git a/parser.js b/parser.js\n--- a/parser.js\n+++ b/parser.js\n@@ -1 +1 @@\n-old\n+new\n';
  if (cmd === 'pr' && sub === 'checks')
    return JSON.stringify([
      {
        name: 'unit-tests',
        state: 'FAILURE',
        link: PR.statusCheckRollup[0].detailsUrl,
      },
    ]);
  if (cmd === 'pr' && sub === 'view') {
    // the current branch has no pull request; a named one (URL or number) is acme/demo#7, named either right after
    // `view` (prGithub.cjs) or after `--` behind the flags (the sidebar's reader, src/session/pullRequestReader.ts)
    const named = argv.includes('--') ? argv[argv.indexOf('--') + 1] : target;
    if (!named || named.startsWith('-')) return null;
    return JSON.stringify(PR);
  }
  return '';
}

{
  const argv = process.argv.slice(2);
  if (process.env.FAKE_GH_LOG) fs.appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify(argv)}\n`);
  // the folder each command ran in, for a test of where the app looks
  if (process.env.FAKE_GH_CWD_LOG) fs.appendFileSync(process.env.FAKE_GH_CWD_LOG, `${JSON.stringify({ cwd: process.cwd(), argv })}\n`);
  // a slow GitHub, as on a poor connection: `pr view` answers after FAKE_GH_DELAY_MS
  const delay = Number(process.env.FAKE_GH_DELAY_MS) || 0;
  if (delay && argv[0] === 'pr' && argv[1] === 'view') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
  // GitHub's hourly GraphQL budget spent: every `pr` command is refused, as gh says it, until the test removes the file
  if (argv[0] === 'pr' && process.env.FAKE_GH_RATE_LIMITED && fs.existsSync(process.env.FAKE_GH_RATE_LIMITED)) {
    process.stderr.write('GraphQL: API rate limit already exceeded for user ID 1.\n');
    process.exit(1);
  }
  // a read held on a slow network, until the test removes the file
  const slow = (argv[0] === 'pr' && argv[1] === 'view') || (argv[0] === 'search' && argv[1] === 'issues');
  while (slow && process.env.FAKE_GH_HOLD && fs.existsSync(process.env.FAKE_GH_HOLD))
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  // the Code Review lists stay, so a test can open a pull request while signed out
  if (argv[1] !== 'prs' && process.env.FAKE_GH_SIGNED_OUT && fs.existsSync(process.env.FAKE_GH_SIGNED_OUT)) {
    process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\n');
    process.exit(1);
  }
  const out = answer(argv);
  if (out === null) {
    process.stderr.write('no pull requests found for branch "main"\n');
    process.exit(1);
  }
  process.stdout.write(`${out}\n`);
}
