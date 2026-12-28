// Review-page navigation and view selection; shared search state and detail views have dedicated modules.

import { useEffectOn } from '../../lib/effects';
import { toast } from '../../store/core';
import { currentCwdForNewChat, projectForThread } from '../../store/projects';
import { errorText } from '../../lib/ignored';
import { basename } from '../../lib/paths';
import { native } from '../../lib/native';
import { relativeTime } from '../../lib/format';
import { Menu, MenuItem, MenuSeparator, Tooltip, useAnchor } from '../ui/Popover';
import { Search, Ellipsis, FileDiff, RefreshCw } from '../ui/icons';
import { isEnter } from '../../lib/focus';

import { useReview, gh, FIELDS, loadLists, type PR } from './review/state';
import { PRView } from './review/PullRequestView';
import { LocalReview } from './review/LocalReview';
import { PrPage } from './pullRequest/PrPage';
import { useFlag } from '../../lib/flags';
import { githubPullRequestUrl, pullRequestParts } from '../../../shared/pullRequest.mjs';
export { noChecksReported } from './review/PullRequestView';

/** Whether the list's row is the pull request picked: a chat's menu picks it by its canonical (lowercased) link. */
const samePullRequest = (picked: PR | null, row: PR) =>
  !!picked && (picked.url === row.url || githubPullRequestUrl(picked.url) === (githubPullRequestUrl(row.url) ?? row.url));

export function ReviewNav() {
  const { lists, selected, error, teamError, query } = useReview();
  const menu = useAnchor();
  // the first time the page opens: the lists stay loaded (Refresh reads them again) when it opens again
  useEffectOn([], () => {
    // cannot reject: loadLists shows a failed search as the page's error
    if (lists.mine === null) void loadLists();
  });
  const openFromQuery = async () => {
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(query) ?? /^#?(\d+)$/.exec(query.trim());
    if (!m) return;
    try {
      const args =
        m.length === 3
          ? ['pr', 'view', m[2], '--repo', m[1], '--json', FIELDS.replace(',repository', '') + ',headRepository']
          : ['pr', 'view', m[1], '--json', FIELDS.replace(',repository', '')];
      // a bare number names a pull request of the folder a new chat would use; its link says which repository that is
      const cwd = m.length === 3 ? undefined : currentCwdForNewChat();
      // run in a folder that is gone, gh fails with nothing to say
      const problem = cwd ? await native.git.problem(cwd) : null;
      if (cwd && problem?.is === 'gone') return toast(`${basename(cwd)} isn’t there any more.`, 'error');
      if (cwd && problem?.is === 'failed') return toast(`Git failed in ${basename(cwd)}: ${problem.why}`, 'error');
      const pr = JSON.parse(await gh(args, cwd));
      const repo = m.length === 3 ? m[1] : pullRequestParts(pr.url)?.repo;
      // another host's link names no repository this page can read
      if (!repo) return toast('Only github.com pull requests can open here.', 'error');
      useReview.setState({ selected: { ...pr, repository: { nameWithOwner: repo, name: repo.slice(repo.indexOf('/') + 1) } } });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const filt = (l: PR[] | null) =>
    (l ?? []).filter((p) => !query || p.title.toLowerCase().includes(query.toLowerCase()) || String(p.number).includes(query));
  const section = (title: string, list: PR[] | null, failed: string | null = null) => (
    <div className="sidebar-section" key={title}>
      <div className="side-label">{title}</div>
      {failed && (
        <div className="side-row empty-note recents" role="alert">
          Couldn't search: {failed}{' '}
          <button type="button" className="btn-pill" onClick={loadLists}>
            Retry
          </button>
        </div>
      )}
      {list === null &&
        [0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton-row">
            <span className="sk a" />
            <span className="sk b" />
          </div>
        ))}
      {list && !failed && filt(list).length === 0 && <div className="side-row empty-note recents">None</div>}
      {filt(list).map((p) => (
        <button
          key={p.url}
          className={`review-pr-row ${samePullRequest(selected, p) ? 'selected' : ''}`}
          onClick={() => useReview.setState({ selected: p })}
        >
          <span className="review-pr-title">{p.title}</span>
          <span className="review-pr-meta">
            {p.repository.name} #{p.number} · {relativeTime(Date.parse(p.updatedAt) / 1000)}
            {p.isDraft ? ' · Draft' : ''}
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title static">Code Review</span>
        <div className="sidebar-header-actions">
          <button ref={menu.ref} className="icon-btn" onClick={menu.toggle} aria-label="Code review options">
            <Ellipsis size={16} />
          </button>
        </div>
      </div>
      <div className="settings-search small">
        <Search size={14} strokeWidth={1.7} />
        <input
          placeholder="Search or paste a PR link"
          value={query}
          onChange={(e) => useReview.setState({ query: e.target.value })}
          onKeyDown={(e) => isEnter(e) && openFromQuery()}
        />
      </div>
      <div className="sidebar-scroll">
        {error && (
          <div className="side-row empty-note recents" role="alert">
            {error}{' '}
            <button type="button" className="btn-pill" onClick={loadLists}>
              Retry
            </button>
          </div>
        )}
        {section('Authored by me', lists.mine)}
        {section('Needs my review', lists.review)}
        {section("Needs my team's review", lists.team, teamError)}
      </div>
      <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-end" width={230}>
        <MenuItem icon={<RefreshCw size={15} />} onSelect={loadLists}>
          Refresh
        </MenuItem>
        <MenuItem icon={<FileDiff size={15} />} onSelect={() => useReview.setState({ selected: null })}>
          Review local changes
        </MenuItem>
      </Menu>
    </aside>
  );
}

export function Review() {
  const selected = useReview((s) => s.selected);
  const pages = useFlag('shared.codeHost.pages');
  const view = () => {
    if (!selected) return <LocalReview />;
    // the page reads by a canonical github.com link; any other (GitHub Enterprise) keeps the view that reads by repository
    const url = pages ? githubPullRequestUrl(selected.url) : null;
    return url ? <PrPage key={url} url={url} /> : <PRView key={selected.url} pr={selected} />;
  };
  return <div className="page review-page">{view()}</div>;
}

export { projectForThread, MenuSeparator, Tooltip };
