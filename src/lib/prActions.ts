// What the pull request page's actions say and when they are offered: the merge question that names the branch and the method, and which actions a pull request in a given state can take.
import type { MergeMethod, PullRequestPage } from './native/codePages';

export const METHOD_WORDS: Record<MergeMethod, string> = {
  squash: 'Squash and merge',
  merge: 'Merge commit',
  rebase: 'Rebase and merge',
};
const METHOD_SHORT: Record<MergeMethod, string> = { squash: 'a squash', merge: 'a merge commit', rebase: 'a rebase' };

/** Why an open question no longer answers: it was asked about other commits. */
export const movedWords = (verb: 'merge' | 'approve') => `New commits were pushed. Look at them before you ${verb}.`;

/** The one question a merge asks: the branch, where it goes and how. */
export function mergeQuestion(page: PullRequestPage, method: MergeMethod, auto: boolean): string {
  const into = `${page.headRefName} into ${page.baseRefName}`;
  return auto ? `Merge ${into} with ${METHOD_SHORT[method]} when checks pass?` : `Merge ${into} with ${METHOD_SHORT[method]}?`;
}

/** What the page offers: a review on an open or draft pull request, ready on a draft, merge on an open one. */
export function offered(page: PullRequestPage) {
  const live = page.state === 'open' || page.state === 'draft';
  return { review: live, ready: page.state === 'draft', merge: page.state === 'open' };
}

/** The sentence under a finished action. */
export function doneWords(done: string): string {
  switch (done) {
    case 'merged':
      return 'Merged.';
    case 'queued':
      return 'Added to the merge queue.';
    case 'sent':
      return 'Merge sent to GitHub.';
    case 'auto':
      return 'It will merge when checks pass.';
    case 'ready':
      return 'Marked ready for review.';
    case 'approve':
      return 'Approved.';
    case 'changes':
      return 'Changes requested.';
    case 'comment':
      return 'Review sent.';
    default:
      return 'Done.';
  }
}
