// Opening a pull request's page from elsewhere in the window (a chat's pull request menu, a chat's row menu): the Code Review page with that pull request picked. Offered only for links the page can read, behind `shared.codeHost.pages`.
import { navigate } from '../../../store/panes';
import { useFlag } from '../../../lib/flags';
import { githubPullRequestUrl, pullRequestParts } from '../../../../shared/pullRequest.mjs';
import { useReview } from '../review/state';

export function openPullRequestPage(url: string): void {
  const { repo, number } = pullRequestParts(url)!;
  // the page reads everything itself by the link; the repository and number are what the older view reads by
  useReview.setState({
    selected: { number, title: '', url, repository: { nameWithOwner: repo, name: repo.split('/')[1] }, updatedAt: '' },
  });
  navigate({ name: 'review' });
}

/** For any link: what opens its page, or null where there is none (another host, or the pages turned off). */
export function usePullRequestPages(): (url: string | null | undefined) => (() => void) | null {
  const on = useFlag('shared.codeHost.pages');
  return (url) => (on && url && githubPullRequestUrl(url) ? () => openPullRequestPage(url) : null);
}
