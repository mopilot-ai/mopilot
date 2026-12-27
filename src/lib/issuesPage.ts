// What the Issues page offers and says: its sources and the lists each has, which rows a search keeps, and the words for an empty list.
import { prefixUnits } from '../../shared/textPrefix.mjs';
import { startRef } from '../../shared/startRef.mjs';
import type { IssueRow, IssueScope, IssueSource } from './native/codePages';

export const SOURCES: { id: IssueSource; label: string }[] = [
  { id: 'github', label: 'GitHub' },
  { id: 'linear', label: 'Linear' },
  { id: 'jira', label: 'Jira' },
];

const SCOPE_LABELS: Record<IssueScope, string> = {
  assigned: 'Assigned',
  created: 'Created',
  mentioned: 'Mentioned',
};
const SCOPES: Record<IssueSource, IssueScope[]> = {
  github: ['assigned', 'created', 'mentioned'],
  linear: ['assigned', 'created'],
  jira: ['assigned', 'created'],
};

export const scopesOf = (source: IssueSource) => SCOPES[source].map((id) => ({ id, label: SCOPE_LABELS[id] }));

/** The scope to show on `source`: the one picked, where the source has it, else its first. */
export const scopeOn = (source: IssueSource, picked: IssueScope) => (SCOPES[source].includes(picked) ? picked : SCOPES[source][0]);

/** A title as a row shows it: a very long one is cut here, and whole on its page. */
export const cutTitle = (title: string, max = ROW_TITLE) => (title.length > max ? `${prefixUnits(title, max - 1).trimEnd()}…` : title);
const ROW_TITLE = 120;

/** The rows whose title, name or label has every word typed. */
export function matching(issues: readonly IssueRow[], query: string): IssueRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return issues.filter((i) => {
    const text = `${i.title} ${i.ref} ${i.labels.map((l) => l.name).join(' ')} ${i.group ?? ''} ${i.state}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

const EMPTY: Record<IssueScope, string> = {
  assigned: 'Nothing assigned to you',
  created: 'No open issues of yours',
  mentioned: 'No open issues mention you',
};

export const emptyWords = (scope: IssueScope, query: string) => (query.trim() ? 'No matches' : EMPTY[scope]);

/** What the filter is called on each source. */
const GROUP_WORDS: Record<IssueSource, { all: string; noun: string }> = {
  github: { all: 'All repositories', noun: 'repository' },
  linear: { all: 'All teams', noun: 'team' },
  jira: { all: 'All projects', noun: 'project' },
};
export const groupWords = (source: IssueSource) => GROUP_WORDS[source];

/** The places the rows come from, each once, in name order. */
export const groupsOf = (issues: readonly IssueRow[]) => [...new Set(issues.flatMap((i) => (i.group ? [i.group] : [])))].sort();

/** The rows in `group`; all of them for none, or for one this list no longer has (a stale choice shows nothing hidden). */
export function inGroup(issues: readonly IssueRow[], group: string | null): IssueRow[] {
  return group && issues.some((i) => i.group === group) ? issues.filter((i) => i.group === group) : [...issues];
}

/** A due date as the row says it, and whether it has passed (the day itself is not late). */
export function dueOf(dueDate: string | null, now = new Date()): { text: string; overdue: boolean } | null {
  if (!dueDate) return null;
  const [y, m, d] = dueDate.split('-').map(Number);
  const due = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const text = due.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(y === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return { text: `Due ${text}`, overdue: due < today };
}

/** Where an issue link, or a Linear key, is read from: the source and the text to read it by; null for anything else. */
export function issueLinkOf(text: string): { source: IssueSource; ref: string; url: string } | null {
  const t = text.trim();
  // a typed key (ENG-12) is a search, not a link
  const found = /^https:\/\//.test(t) ? startRef(t) : null;
  if (!found) return null;
  if (found.kind === 'linear') return { source: 'linear', ref: found.key, url: t };
  if (found.kind === 'jira') return { source: 'jira', ref: found.key, url: t.replace(/[?#].*$/, '') };
  if (found.kind === 'issue' && found.host === 'github.com' && found.repo) {
    const url = `https://github.com/${found.repo}/issues/${found.number}`;
    return { source: 'github', ref: `${found.repo} #${found.number}`, url };
  }
  return null;
}

/** A row standing for an issue not listed (a pasted link), until its own read fills it in. */
export function stubRow(link: { source: IssueSource; ref: string; url: string }): IssueRow {
  const repo = link.source === 'github' ? link.ref.split(' ')[0] : null;
  return {
    url: link.url,
    ref: link.ref,
    repo,
    title: link.ref,
    state: '',
    labels: [],
    updatedAt: null,
    dueDate: null,
    blocked: false,
    group: repo,
    closeReason: null,
    subIssues: null,
  };
}
