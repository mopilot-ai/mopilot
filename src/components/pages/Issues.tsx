// The Issues page (behind `shared.codeHost.pages`): the nav picks a source and a list and searches it; the page shows the issue opened.

import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../store/panes';
import { relativeTime } from '../../lib/format';
import {
  cutTitle,
  dueOf,
  emptyWords,
  groupsOf,
  groupWords,
  inGroup,
  issueLinkOf,
  matching,
  scopeOn,
  scopesOf,
  SOURCES,
} from '../../lib/issuesPage';
import { ChevronDown, CircleDot, RefreshCw, Search, Spinner } from '../ui/icons';
import { Menu, MenuItem, useAnchor } from '../ui/Popover';
import { useListbox } from '../ui/MenuList';
import { IssueDetail } from './issues/IssueDetail';
import { listKey, loadIssues, openIssue, rememberChoice, useIssues } from './issues/state';
import styles from './issues/issues.module.css';

export function IssuesNav() {
  const { source, scope: picked, query, lists, selected, group: groups } = useIssues();
  const scope = scopeOn(source, picked);
  const list = lists[listKey(source, scope)];
  const menu = useAnchor();
  const words = groupWords(source);
  const places = list?.issues ? groupsOf(list.issues) : [];
  // a choice the list no longer has hides nothing and shows as none
  const group = groups[source] && places.includes(groups[source]) ? groups[source] : null;
  const pasted = issueLinkOf(query);
  const pick = (patch: Partial<ReturnType<typeof useIssues.getState>>) => {
    useIssues.setState(patch);
    rememberChoice();
  };
  // read each time a list shows, over the rows it had: a tracker may have been connected, or an account changed, since
  useEffect(() => loadIssues(source, scope), [source, scope]);
  const rows = list?.issues ? matching(inGroup(list.issues, group), pasted ? '' : query) : null;
  const error = list?.error;
  // the arrow keys move through the rows from the search box, Enter opens the one on (the pasted link first)
  const lead = pasted ? 1 : 0;
  const box = useListbox(lead + (rows?.length ?? 0), (i) =>
    pasted && i === 0 ? openIssue(pasted) : useIssues.setState({ selected: { source, row: rows![i - lead] } }),
  );
  const [typing, setTyping] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const on = box.index;
  useEffect(() => {
    if (typing) listRef.current?.querySelectorAll('[role=option]')[on]?.scrollIntoView?.({ block: 'nearest' });
  }, [typing, on]);
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title static">Issues</span>
        <div className="sidebar-header-actions">
          <button type="button" className="icon-btn" aria-label="Refresh issues" onClick={() => loadIssues(source, scope, true)}>
            {list?.loading ? <Spinner size={15} /> : <RefreshCw size={15} />}
          </button>
        </div>
      </div>
      <div className={styles.pickers}>
        <div className="segmented" role="tablist" aria-label="Source">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={source === s.id}
              className={source === s.id ? 'on' : ''}
              onClick={() => pick({ source: s.id })}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="List">
          {scopesOf(source).map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={scope === s.id}
              className={scope === s.id ? 'on' : ''}
              onClick={() => pick({ scope: s.id })}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {places.length > 1 && (
        <div className={styles.pickers}>
          <button ref={menu.ref} type="button" className="btn-pill" aria-label={`Filter by ${words.noun}`} onClick={menu.toggle}>
            {group ?? words.all} <ChevronDown size={12} />
          </button>
          <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-start" width={240}>
            <MenuItem checked={!group} onSelect={() => pick({ group: { ...groups, [source]: undefined } })}>
              {words.all}
            </MenuItem>
            {places.map((p) => (
              <MenuItem key={p} checked={group === p} onSelect={() => pick({ group: { ...groups, [source]: p } })}>
                {p}
              </MenuItem>
            ))}
          </Menu>
        </div>
      )}
      <div className="settings-search small">
        <Search size={14} strokeWidth={1.7} />
        <input
          placeholder="Search or paste an issue link"
          aria-label="Search issues"
          {...box.field}
          value={query}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          onChange={(e) => {
            useIssues.setState({ query: e.target.value });
            box.setIndex(0);
          }}
        />
      </div>
      <div className="sidebar-scroll" ref={listRef} id={box.listId} role="listbox" aria-label="Issues">
        {error && (
          <div className={styles.notice} role="alert">
            <span>{error.error}</span>
            {error.reason === 'not_connected' ? (
              <button type="button" className="btn-pill" onClick={() => navigate({ name: 'settings', section: 'connectors' })}>
                Open Connectors
              </button>
            ) : (
              <button type="button" className="btn-pill" onClick={() => loadIssues(source, scope, true)}>
                Retry
              </button>
            )}
          </div>
        )}
        {!rows && !error && (
          <div role="status" aria-label="Loading issues">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton-row">
                <span className="sk a" />
                <span className="sk b" />
              </div>
            ))}
          </div>
        )}
        {pasted && (
          <button
            type="button"
            className={`review-pr-row ${typing && box.index === 0 ? styles.active : ''}`}
            {...box.option(0)}
            onClick={() => openIssue(pasted)}
          >
            <span className="review-pr-title">
              <CircleDot size={13} /> Open {pasted.ref}
            </span>
            <span className="review-pr-meta">{pasted.url}</span>
          </button>
        )}
        {rows && !rows.length && !pasted && <div className="side-row empty-note recents">{emptyWords(scope, query)}</div>}
        {rows?.map((i, n) => {
          const due = dueOf(i.dueDate);
          return (
            <button
              key={i.url}
              type="button"
              className={`review-pr-row ${selected?.row.url === i.url ? 'selected' : ''} ${typing && box.index === lead + n ? styles.active : ''}`}
              {...box.option(lead + n)}
              onClick={() => useIssues.setState({ selected: { source, row: i } })}
            >
              <span className="review-pr-title" dir="auto">
                {cutTitle(i.title)}
              </span>
              <span className="review-pr-meta">
                {i.ref}
                {i.updatedAt ? ` · ${relativeTime(Date.parse(i.updatedAt) / 1000)}` : ''}
                {due && <span className={due.overdue ? styles.overdue : ''}> · {due.text}</span>}
                {i.blocked && <span className={styles.overdue}> · Blocked</span>}
                {i.subIssues && (
                  <>
                    {' · '}
                    <span className={styles.nowrap}>
                      {i.subIssues.done}/{i.subIssues.total} sub-issues
                    </span>
                  </>
                )}
              </span>
            </button>
          );
        })}
        {rows && list?.more && <div className="side-row empty-note recents">Showing the {list.issues!.length} most recently updated</div>}
      </div>
    </aside>
  );
}

export function Issues() {
  const selected = useIssues((s) => s.selected);
  return (
    <div className="page review-page">
      {selected ? (
        <IssueDetail key={selected.row.url} source={selected.source} row={selected.row} />
      ) : (
        <p className={styles.none}>Select an issue</p>
      )}
    </div>
  );
}
