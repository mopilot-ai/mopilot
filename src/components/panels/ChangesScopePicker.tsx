// The Changes pane's two pickers: a commit of the branch (found by subject or id), or a branch to compare with.
import { useRef, useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import type { ChangesHistory } from '../../lib/changesSource';
import type { HistoryCommit, HistoryRef } from '../../../shared/gitHistory.mjs';
import { relativeTime } from '../../lib/format';
import { errorText } from '../../lib/ignored';
import { Popover } from '../ui/Popover';
import { MenuRow, useListbox } from '../ui/MenuList';
import { Check, Search } from '../ui/icons';

/** Rows drawn at once; a repo can have thousands of branches, so the rest are reached by searching. */
const SHOWN = 200;
/** How long typing rests before the commits are searched. */
const TYPING_MS = 200;

export type PickerKind = 'commits' | 'refs';

type Row = { key: string; title: string; desc: string; picked: string; older?: boolean };

const commitRows = (commits: HistoryCommit[]): Row[] =>
  commits.map((c, i) => ({
    key: c.sha,
    title: c.subject || '(no message)',
    desc: `${c.short} · ${relativeTime(c.at)}${c.merge ? ' · merge' : ''}`,
    picked: `commit:${c.sha}`,
    // the line between the branch's own commits and the ones before it
    older: !c.own && !!commits[i - 1]?.own,
  }));

const refRows = (refs: HistoryRef[]): Row[] =>
  refs.map((r) => ({ key: r.ref, title: r.name, desc: r.remote ? 'Remote' : '', picked: `compare:${r.ref}` }));

export function ChangesScopePicker({
  kind,
  history,
  anchor,
  onClose,
  selected,
  onPick,
}: {
  kind: PickerKind | null;
  history: ChangesHistory;
  anchor: HTMLElement | null;
  onClose: () => void;
  selected: string;
  onPick: (scope: `commit:${string}` | `compare:${string}`) => void;
}) {
  const [q, setQ] = useState('');
  // an answer, or what went wrong, with the search it was for: rows of an older search are never shown or picked
  const [answer, setFound] = useState<{ q: string; commits: HistoryCommit[]; refs: HistoryRef[]; more: boolean } | null>(null);
  const [failed, setError] = useState<{ q: string; text: string } | null>(null);
  const request = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const query = q.trim();
  // branches are filtered here, so only a commit search reads again as the person types
  const searched = kind === 'commits' ? query : '';
  const found = answer?.q === searched ? answer : null;
  const error = failed?.q === searched ? failed.text : '';

  /** Reads the commits from `skip` on (keeping `before` above them), or the branches; only the newest read is shown. */
  const load = async (skip: number, before: HistoryCommit[]) => {
    const mine = ++request.current;
    setError(null);
    try {
      const next =
        kind === 'refs'
          ? { commits: [], refs: await history.refs(), more: false }
          : await history.commits({ skip, query }).then((r) => ({ commits: [...before, ...r.commits], refs: [], more: r.more }));
      if (mine === request.current) setFound({ q: searched, ...next });
    } catch (e) {
      if (mine === request.current) setError({ q: searched, text: errorText(e) });
    }
  };

  useEffectOn([kind], () => {
    setQ('');
    setFound(null);
    if (kind) requestAnimationFrame(() => inputRef.current?.focus());
  });
  useEffectOn([kind, history, searched], () => {
    if (!kind) return;
    const timer = setTimeout(() => void load(0, []), searched ? TYPING_MS : 0);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  });

  const needle = query.toLowerCase();
  const matches = !found
    ? []
    : kind === 'refs'
      ? refRows(found.refs.filter((r) => r.name.toLowerCase().includes(needle)))
      : commitRows(found.commits);
  const rows = kind === 'refs' ? matches.slice(0, SHOWN) : matches;
  const more = !!found?.more;
  const box = useListbox(rows.length + (more ? 1 : 0), (i) => {
    if (i === rows.length) void load(found!.commits.length, found!.commits);
    else onPick(rows[i].picked as `commit:${string}`);
  });
  const { setIndex } = box;
  useEffectOn([kind, query, setIndex], () => {
    setIndex(0);
  });
  const name = kind === 'refs' ? 'Search branches' : 'Search commits by message or id';

  return (
    <Popover anchor={anchor} open={!!kind} onClose={onClose} placement="bottom-start">
      <div className="menu changes-picker">
        <div className="menu-search">
          <Search size={15} strokeWidth={1.7} />
          <input
            ref={inputRef}
            placeholder={`${name}…`}
            aria-label={name}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            {...box.field}
          />
        </div>
        <div className="menu-sep" />
        <div className="menu-scroll" id={box.listId} role="listbox" aria-label={kind === 'refs' ? 'Branches' : 'Commits'}>
          {error && (
            <div className="menu-empty" role="alert">
              {error}
            </div>
          )}
          {!found && !error && <div className="menu-empty">Loading…</div>}
          {rows.map((row, i) => (
            <div key={row.key} role="presentation">
              {row.older && <div className="menu-empty">Older commits</div>}
              <MenuRow
                className={i === box.index ? 'kbd-active' : ''}
                {...box.option(i)}
                onClick={() => onPick(row.picked as `commit:${string}`)}
              >
                <span className="menu-label">
                  <span className="menu-title">{row.title}</span>
                  {row.desc && <span className="menu-desc">{row.desc}</span>}
                </span>
                <span className="menu-check">{row.picked === selected ? <Check size={15} strokeWidth={2} /> : null}</span>
              </MenuRow>
            </div>
          ))}
          {more && (
            <MenuRow
              className={box.index === rows.length ? 'kbd-active' : ''}
              {...box.option(rows.length)}
              onClick={() => void load(found!.commits.length, found!.commits)}
            >
              <span className="menu-label">
                <span className="menu-title">Show older commits</span>
              </span>
            </MenuRow>
          )}
          {matches.length > rows.length && <div className="menu-empty">{matches.length - rows.length} more · search to narrow</div>}
          {found && !rows.length && <div className="menu-empty">{kind === 'refs' ? 'No branches' : 'No commits'}</div>}
        </div>
      </div>
    </Popover>
  );
}
