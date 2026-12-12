// Types of shared/prReviewThreads.mjs: GitHub's review threads, read defensively.
export type ReviewComment = {
  id: string;
  author: string;
  body: string;
  url: string;
};
export type ReviewThread = {
  id: string;
  path: string;
  /** the line it sits on now (null: GitHub no longer places it, the code under it changed) */
  line: number | null;
  side: 'L' | 'R';
  resolved: boolean;
  outdated: boolean;
  comments: ReviewComment[];
};
export const REVIEW_THREADS_QUERY: string;
export function parseReviewThreads(json: unknown): {
  head: string | null;
  threads: ReviewThread[];
  limited: boolean;
};
