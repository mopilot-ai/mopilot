// What the pull request page makes of a read: where the pull request stands and what moves it forward, its checks in the order they matter, its inline threads by file, whether it is worth polling, and what each "in a new chat" action asks.
import {
  classifyCheckOutcome,
  summarizeChecks,
  type CheckOutcome,
  type CheckSummary,
} from '../../shared/vendor/orca-pages/checkSummary.mjs';
import { resolveMergeStateKind, type MergeStateKind } from '../../shared/vendor/orca-pages/mergeState.mjs';
import type { ReviewThread } from '../../shared/prReviewThreads.mjs';
import type { PageCheck, PullRequestPage } from './native/codePages';
import { pluralize } from './format';

/** How often a page with a running check is read again while the window shows. */
export const LIVE_POLL_MS = 20_000;

export type Tone = 'success' | 'warning' | 'danger' | 'neutral';

export interface PageStatus {
  kind: MergeStateKind;
  tone: Tone;
  label: string;
  canFixChecks: boolean;
}

const failing = (n: number) => `${pluralize(n, 'check')} failing`;

export function pageStatus(page: PullRequestPage): PageStatus {
  const summary = summarizeChecks(page.checks);
  const kind = resolveMergeStateKind({
    state: page.state,
    reviewDecision: page.reviewDecision,
    mergeable: page.mergeable,
    mergeStateStatus: page.mergeStateStatus,
    checksState: summary.state,
  });
  const over = kind === 'merged' || kind === 'closed';
  const canFixChecks = !over && summary.failed > 0;
  const base = page.baseRefName || 'the base branch';
  const [tone, label] = ((): [Tone, string] => {
    switch (kind) {
      case 'merged':
        return ['neutral', `Merged into ${base}`];
      case 'closed':
        return ['danger', 'Closed without merging'];
      default:
        break;
    }
    // what only the author can clear comes before what reviewers and checks say, on a draft too (the copied order
    // names a missing review first)
    if (page.mergeable === 'CONFLICTING' || page.mergeStateStatus === 'DIRTY') return ['danger', `Conflicts with ${base}`];
    if (kind === 'changes_requested') return ['danger', 'Changes requested'];
    if (summary.failed) return ['danger', failing(summary.failed)];
    const running = runningChecks(page.checks);
    if (running) return ['warning', `${pluralize(running, 'check')} running`];
    if (summary.pending) return ['warning', `${pluralize(summary.pending, 'check')} waiting for approval`];
    if (kind === 'draft') return ['neutral', 'Draft'];
    if (kind === 'review_required') return ['warning', 'Waiting for review'];
    if (kind === 'behind') return ['warning', `Behind ${base}`];
    if (kind === 'blocked') return ['warning', 'Blocked by a branch rule'];
    if (kind === 'checking') return ['neutral', 'Checking whether it can merge'];
    return ['success', summary.state === 'success' ? 'Checks passed' : 'No conflicts'];
  })();
  return { kind, tone, label, canFixChecks };
}

/** Checks that will finish on their own: one waiting for somebody's approval will not. */
export const runningChecks = (checks: readonly PageCheck[]) =>
  checks.filter((c) => classifyCheckOutcome(c) === 'pending' && c.conclusion !== 'action_required').length;

export const checkSummary = (page: PullRequestPage): CheckSummary => summarizeChecks(page.checks);

const ORDER: Record<CheckOutcome, number> = {
  failed: 0,
  pending: 1,
  neutral: 2,
  passed: 3,
};

export function orderedChecks(checks: readonly PageCheck[]): { check: PageCheck; outcome: CheckOutcome }[] {
  return checks
    .map((check) => ({ check, outcome: classifyCheckOutcome(check) }))
    .sort((a, b) => ORDER[a.outcome] - ORDER[b.outcome] || a.check.name.localeCompare(b.check.name));
}

const WORDS: Record<string, string> = {
  success: 'passed',
  failure: 'failed',
  error: 'failed',
  skipped: 'skipped',
  cancelled: 'cancelled',
  timed_out: 'timed out',
  startup_failure: 'didn’t start',
  action_required: 'waiting for approval',
  neutral: 'neutral',
  stale: 'stale',
};

/** "failed", "running", "queued": the host's conclusion or status in words, with how long a finished run took. */
export function checkWords(check: PageCheck, duration: (ms: number) => string): string {
  const word = check.conclusion
    ? (WORDS[check.conclusion] ?? check.conclusion.replace(/_/g, ' '))
    : check.status === 'in_progress'
      ? 'running'
      : check.status.replace(/_/g, ' ') || 'pending';
  const took = Date.parse(check.completedAt ?? '') - Date.parse(check.startedAt ?? '');
  return took >= 1000 && check.conclusion !== 'skipped' ? `${word} · ${duration(took)}` : word;
}

/** A merged or closed pull request no longer changes on its own; an open one with a running check does soon. */
export function pollEvery(page: PullRequestPage | null): number | null {
  if (!page) return null;
  if (page.state === 'merged' || page.state === 'closed') return null;
  return runningChecks(page.checks) || (page.mergeable === 'UNKNOWN' && page.state === 'open') ? LIVE_POLL_MS : Infinity;
}

/** Threads by file in file order, each file's by line; resolved ones last. */
export function threadsByFile(threads: readonly ReviewThread[]): { path: string; threads: ReviewThread[] }[] {
  const files = new Map<string, ReviewThread[]>();
  for (const t of threads) files.set(t.path, [...(files.get(t.path) ?? []), t]);
  return [...files]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, own]) => ({
      path,
      threads: own.sort((a, b) => Number(a.resolved) - Number(b.resolved) || (a.line ?? 0) - (b.line ?? 0)),
    }));
}

export const unresolvedCount = (page: PullRequestPage) => page.threads.filter((t) => !t.resolved).length;

// Each request names the pull request by its link and number only: titles, comments and check names are anyone's text.
const read = (p: PullRequestPage) => `Use \`gh pr view ${p.url}\` and \`gh pr diff ${p.url}\` to read it.`;
const named = (p: PullRequestPage) => `pull request ${p.url} (#${p.number} in ${p.repo})`;

export const reviewRequest = (p: PullRequestPage) =>
  `Review ${named(p)}. ${read(p)} Find bugs, regressions, security issues and risky changes; list findings by severity with file and line references. Do not push or comment on GitHub.`;

export const fixChecksRequest = (p: PullRequestPage) =>
  `Fix the failing checks on ${named(p)}. ${read(p)} Use \`gh pr checks ${p.url}\` and the failing runs' logs to find the cause, check out its branch, and fix it. Ask before pushing.`;

export const addressRequest = (p: PullRequestPage) =>
  `Address the unresolved review comments on ${named(p)}. ${read(p)} Check out its branch and, for each comment, make the change or say why not. Ask before pushing or replying on GitHub.`;
