// window.native.codePages's types (the pull request and Issues pages' reads), merged into NativeApi; the calls are declared in electron/bridge/codePages.cjs.
import type { ReviewThread } from '../../../shared/prReviewThreads.mjs';

export type PageRefusal = {
  ok: false;
  reason: 'signed_out' | 'no_cli' | 'not_connected' | 'not_found' | 'rate_limited' | 'unsupported' | 'failed';
  error: string;
};

export interface PageCheck {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface PageComment {
  id: string;
  author: string;
  body: string;
  at: string | null;
  kind: 'comment' | 'approved' | 'changes' | 'commented';
  url: string | null;
}

export interface PageReviewer {
  login: string;
  state: 'approved' | 'changes' | 'commented' | 'requested';
}

/** One pull request as its page shows it (electron/platform/codeHost/github/page.cjs). */
export interface PullRequestPage {
  /** the canonical link */
  url: string;
  webUrl: string;
  repo: string;
  number: number;
  title: string;
  state: 'open' | 'draft' | 'merged' | 'closed';
  author: string;
  head: string;
  headRefName: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: { path: string; additions: number; deletions: number }[];
  body: string;
  updatedAt: string | null;
  mergeable: string | null;
  mergeStateStatus: string | null;
  reviewDecision: string | null;
  reviewers: PageReviewer[];
  comments: PageComment[];
  checks: PageCheck[];
  threads: ReviewThread[];
  threadsLimited: boolean;
  threadsError: string | null;
}

export type MergeMethod = 'squash' | 'merge' | 'rebase';
/** What the user asked of a pull request on its page (electron/platform/codeHost/github/actions.cjs). */
export type PrAction =
  | { type: 'review'; verdict: 'approve' | 'changes' | 'comment'; body: string; head: string }
  | { type: 'ready' }
  | { type: 'merge'; method: MergeMethod; head: string; auto: boolean }
  | { type: 'reply'; thread: string; body: string }
  | { type: 'resolve'; thread: string; resolved: boolean };
export interface MergeOptions {
  methods: MergeMethod[];
  default: MergeMethod | null;
  /** the repository can merge once checks pass */
  auto: boolean;
}
/** The facts on a hover card over a GitHub pull request or issue link (electron/platform/codeHost/github/peek.cjs). */
export interface LinkPeek {
  kind: 'pull' | 'issue';
  repo: string;
  number: number;
  title: string;
  state: string;
  reason: string | null;
  author: string | null;
  labels: { name: string; color: string | null }[];
  checks: { total: number; passed: number; failed: number; running: number } | null;
}

export type IssueSource = 'github' | 'linear' | 'jira';
export type IssueScope = 'assigned' | 'created' | 'mentioned';

export interface IssueRow {
  url: string;
  /** how its tracker names it: acme/demo #31, ENG-12 */
  ref: string;
  /** GitHub's repository; null for a tracker issue */
  repo: string | null;
  title: string;
  state: string;
  /** `color`: six hex digits, no #; null where the tracker has none (Jira) */
  labels: { name: string; color: string | null }[];
  updatedAt: string | null;
  /** YYYY-MM-DD, Linear's and Jira's due date */
  dueDate: string | null;
  /** an open issue blocks it */
  blocked: boolean;
  /** what the list can be narrowed to: GitHub's repository, Linear's team, Jira's project */
  group: string | null;
  /** why a closed issue closed: Completed, Not planned, Duplicate, or Jira's resolution */
  closeReason: string | null;
  /** GitHub's sub-issues: how many are closed of how many; null for none, and for a tracker without them */
  subIssues: { done: number; total: number } | null;
}

export interface IssuePage extends IssueRow {
  author: string | null;
  body: string;
  /** the newest comments, oldest first */
  comments: {
    id: string;
    author: string;
    body: string;
    at: string | null;
    url: string | null;
  }[];
  /** older comments were left out */
  moreComments: boolean;
  /** why the comments are not shown, where the tracker's connection cannot read them */
  commentsNote: string | null;
}

declare module '../native' {
  interface NativeApi {
    codePages: {
      pullRequest(url: string): Promise<{ ok: true; page: PullRequestPage } | PageRefusal>;
      diff(url: string): Promise<{ ok: true; diff: string } | PageRefusal>;
      act(url: string, action: PrAction): Promise<{ ok: true; done: string } | PageRefusal>;
      mergeOptions(url: string): Promise<{ ok: true; options: MergeOptions } | PageRefusal>;
      peek(url: string): Promise<{ ok: true; peek: LinkPeek } | PageRefusal>;
      issues(source: IssueSource, scope: IssueScope): Promise<{ ok: true; issues: IssueRow[]; more: boolean } | PageRefusal>;
      /** `pullRequest`: the link is a pull request's (GitHub numbers both in one series), whose page opens instead */
      issue(source: IssueSource, url: string): Promise<{ ok: true; issue: IssuePage } | { ok: true; pullRequest: string } | PageRefusal>;
    };
  }
}
