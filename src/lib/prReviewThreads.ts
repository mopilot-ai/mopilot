// A pull request's review threads as the Changes pane shows them under their lines: GitHub's GraphQL answer read defensively, the PR a URL names, the order "Next unresolved comment" walks, and the request "Answer review comments" sends the chat.

import { REVIEW_THREADS_QUERY, parseReviewThreads, type ReviewComment, type ReviewThread } from '../../shared/prReviewThreads.mjs';

export type { ReviewComment, ReviewThread };
export { REVIEW_THREADS_QUERY, parseReviewThreads };
export type PrRef = { owner: string; name: string; number: number };

/** The owner, repository and number of a github.com pull request URL, or null for any other URL. */
export function prRef(url: string): PrRef | null {
  // plain names only: they are written into the request "Answer review comments" sends the chat
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/.exec(url);
  return m ? { owner: m[1], name: m[2], number: Number(m[3]) } : null;
}

/** The unresolved threads in the order the pane shows them: by file, then by line (ones GitHub no longer places first). */
export function unresolvedOrder(threads: readonly ReviewThread[]): ReviewThread[] {
  return threads.filter((t) => !t.resolved).sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
}

/** The unresolved thread after `current` (the first one when none is current, or it is gone), going round. */
export function nextUnresolved(threads: readonly ReviewThread[], current: string | null): ReviewThread | null {
  const order = unresolvedOrder(threads);
  if (!order.length) return null;
  const at = order.findIndex((t) => t.id === current);
  return order[(at + 1) % order.length];
}

/** What "Answer review comments" asks the chat, on every harness. */
export const answerReviewRequest = (pr: PrRef) =>
  `Read the unresolved review comments on ${pr.owner}/${pr.name}#${pr.number} and address each one: make the change, or reply with why not.`;
