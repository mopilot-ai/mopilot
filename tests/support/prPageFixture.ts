// Pull request pages as main answers them, for the page's model and window tests.
import type { PageCheck, PullRequestPage } from '../../src/lib/native/codePages';

export const URL_ = 'https://github.com/acme/demo/pull/7';

export const check = (name: string, conclusion: string | null, status = 'completed'): PageCheck => ({
  name,
  conclusion,
  status,
  url: null,
  startedAt: null,
  completedAt: null,
});

export const thread = (id: string, path: string, line: number | null, resolved = false) => ({
  id,
  path,
  line,
  side: 'R' as const,
  resolved,
  outdated: line === null,
  comments: [{ id: `${id}-c`, author: 'cy', body: `thread ${id}`, url: id === '1' ? 'https://github.com/acme/demo/pull/7#r1' : '' }],
});

export const page = (more: Partial<PullRequestPage> | Record<string, unknown> = {}): PullRequestPage => ({
  url: URL_,
  webUrl: URL_,
  repo: 'acme/demo',
  number: 7,
  title: 'Fix the parser',
  state: 'open',
  author: 'amy',
  head: 'h1',
  headRefName: 'fix/parser',
  baseRefName: 'main',
  additions: 3,
  deletions: 1,
  changedFiles: 1,
  files: [{ path: 'parser.js', additions: 3, deletions: 1 }],
  body: 'Parser fix.',
  updatedAt: '2026-01-01T00:00:00Z',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: null,
  reviewers: [],
  comments: [],
  checks: [],
  threads: [],
  threadsLimited: false,
  threadsError: null,
  ...(more as Partial<PullRequestPage>),
});
