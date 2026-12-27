// The Issues page's shared state: the source, list and search picked, each list as it was last read, and the issue open. A late answer for a list read again since is dropped; a failed read keeps the rows it had, and one that finds the account signed out or disconnected drops everything read from that source.
import { create } from 'zustand';
import { native } from '../../../lib/native';
import { errorText, noteIgnored } from '../../../lib/ignored';
import { stubRow } from '../../../lib/issuesPage';
import type { IssueRow, IssueScope, IssueSource, PageRefusal } from '../../../lib/native/codePages';

export interface IssueList {
  issues: IssueRow[] | null;
  more: boolean;
  error: PageRefusal | null;
  loading: boolean;
  /** when the rows were read, ms; 0 for none */
  at: number;
}

/** A list read this recently is shown as it is when picked again (GitHub limits searches); Refresh and Retry read again. */
export const FRESH_MS = 60_000;

const KEY = 'issues.choice';
const SOURCE_IDS: IssueSource[] = ['github', 'linear', 'jira'];
const SCOPE_IDS: IssueScope[] = ['assigned', 'created', 'mentioned'];
type Choice = {
  source: IssueSource;
  scope: IssueScope;
  group: Partial<Record<IssueSource, string>>;
};

/** The source, list and repository, team or project last picked, as this window's profile kept them. */
function remembered(): Choice {
  const none: Choice = { source: 'github', scope: 'assigned', group: {} };
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    const group: Choice['group'] = {};
    for (const id of SOURCE_IDS) if (typeof saved?.group?.[id] === 'string') group[id] = saved.group[id];
    return {
      source: SOURCE_IDS.includes(saved?.source) ? saved.source : none.source,
      scope: SCOPE_IDS.includes(saved?.scope) ? saved.scope : none.scope,
      group,
    };
  } catch {
    return none;
  }
}

/** Keeps the choice as picked; a profile that cannot store it just starts from the first list next time. */
export function rememberChoice(): void {
  const { source, scope, group } = useIssues.getState();
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ source, scope, group }));
  } catch (e) {
    // storage full or off: the choice lasts until the window closes
    noteIgnored('keep the Issues page choice', e);
  }
}

export const useIssues = create<{
  source: IssueSource;
  scope: IssueScope;
  /** the repository, team or project each source is narrowed to */
  group: Partial<Record<IssueSource, string>>;
  query: string;
  lists: Record<string, IssueList>;
  selected: { source: IssueSource; row: IssueRow } | null;
}>(() => ({ ...remembered(), query: '', lists: {}, selected: null }));

const NONE: IssueList = {
  issues: null,
  more: false,
  error: null,
  loading: false,
  at: 0,
};
export const listKey = (source: IssueSource, scope: IssueScope) => `${source}:${scope}`;

export const thrown = (e: unknown): PageRefusal => ({
  ok: false,
  reason: 'failed',
  error: errorText(e),
});

const newest = new Map<string, number>();

/** Reads a list. A list with rows read in the last minute, or already being read, stays as it is unless `force`. */
export function loadIssues(source: IssueSource, scope: IssueScope, force = false): void {
  const key = listKey(source, scope);
  const had = useIssues.getState().lists[key];
  if (!force && had && (had.loading || (had.issues && !had.error && Date.now() - had.at < FRESH_MS))) return;
  const n = (newest.get(key) ?? 0) + 1;
  newest.set(key, n);
  const put = (change: (was: IssueList) => IssueList) =>
    useIssues.setState((s) => ({
      lists: { ...s.lists, [key]: change(s.lists[key] ?? NONE) },
    }));
  put((was) => ({ ...was, loading: true }));
  native.codePages
    .issues(source, scope)
    .catch(thrown)
    .then((r) => {
      if (newest.get(key) !== n) return;
      if (!r.ok && (r.reason === 'signed_out' || r.reason === 'not_connected')) return forget(source, key, r);
      put((was) =>
        r.ok
          ? {
              issues: r.issues,
              more: r.more,
              error: null,
              loading: false,
              at: Date.now(),
            }
          : { ...was, error: r, loading: false },
      );
    });
}

/** What was read from `source` was another sign-in's: its lists and the issue open go, and `key` says why. */
function forget(source: IssueSource, key: string, error: PageRefusal) {
  useIssues.setState((s) => {
    const lists = Object.fromEntries(Object.entries(s.lists).filter(([k]) => !k.startsWith(`${source}:`)));
    // a read of another of its lists still out answers for the old sign-in
    for (const k of Object.keys(s.lists)) if (k !== key && k.startsWith(`${source}:`)) newest.set(k, newest.get(k)! + 1);
    return {
      lists: { ...lists, [key]: { ...NONE, error } },
      selected: s.selected?.source === source ? null : s.selected,
    };
  });
}

/** Opens an issue the page was not asked for by a list: a pasted link (in the page's search or the search palette). */
export function openIssue(link: { source: IssueSource; ref: string; url: string }): void {
  useIssues.setState({
    source: link.source,
    query: '',
    selected: { source: link.source, row: stubRow(link) },
  });
  rememberChoice();
}
