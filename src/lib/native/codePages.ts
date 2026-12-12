// window.native.codePages's types (the pull request page's reads), merged into NativeApi; the calls are declared in electron/bridge/codePages.cjs.
import type { ReviewThread } from '../../../shared/prReviewThreads.mjs';

export type PageRefusal = {
  ok: false;
  reason: 'signed_out' | 'no_cli' | 'not_found' | 'rate_limited' | 'unsupported' | 'failed';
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

declare module '../native' {
  interface NativeApi {
    codePages: {
      pullRequest(url: string): Promise<{ ok: true; page: PullRequestPage } | PageRefusal>;
      diff(url: string): Promise<{ ok: true; diff: string } | PageRefusal>;
    };
  }
}
