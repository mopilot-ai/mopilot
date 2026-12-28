// The list under a file's header that the outline, a lookup's results and the file's history are shown in: arrows, Enter and Esc.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useEffectOn } from '../../../lib/effects';
import { typesElsewhere } from '../../../lib/fileNav';
import { imeComposing, isEnter } from '../../../lib/focus';
import { X } from '../../ui/icons';

export type NavRow = {
  key: string;
  /** what the filter reads and the row says first */
  name: string;
  detail?: string;
  meta?: string;
  badge?: string;
  depth?: number;
  current?: boolean;
  onPick: () => void;
};

export function FileNavList({
  label,
  rows,
  filter,
  empty,
  note,
  onClose,
}: {
  label: string;
  rows: NavRow[];
  /** a field that narrows the rows by name, in place of the heading */
  filter?: string;
  empty?: ReactNode;
  note?: string;
  onClose: () => void;
}) {
  const [term, setTerm] = useState('');
  const shown = term ? rows.filter((r) => r.name.toLowerCase().includes(term.toLowerCase())) : rows;
  const [picked, setPicked] = useState<number | null>(null);
  const current = rows.findIndex((r) => r.current);
  const active = Math.min(picked ?? Math.max(current, 0), shown.length - 1);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!typesElsewhere()) (input.current ?? list.current)?.focus();
  }, []);
  useEffectOn([active], () => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });
  return (
    <div
      ref={box}
      className="file-nav"
      onKeyDown={(e) => {
        if (imeComposing(e)) return;
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') setPicked(Math.min(active + 1, shown.length - 1));
        else if (e.key === 'ArrowUp') setPicked(Math.max(active - 1, 0));
        // Enter on a button of the head (Close) or of the note is that button's own press
        else if (isEnter(e) && !(e.target as Element).closest('button:not([role="option"])')) shown[active]?.onPick();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="file-nav-head">
        {filter ? (
          <input
            ref={input}
            className="file-nav-filter"
            aria-label={filter}
            placeholder={filter}
            value={term}
            spellCheck={false}
            onChange={(e) => {
              setTerm(e.target.value);
              setPicked(0);
            }}
          />
        ) : (
          <span className="file-nav-title">{label}</span>
        )}
        <button type="button" className="icon-btn xs" aria-label={`Close ${label}`} onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div ref={list} className="file-nav-list" role="listbox" aria-label={label} tabIndex={-1}>
        {shown.map((row, i) => (
          <button
            type="button"
            key={row.key}
            role="option"
            tabIndex={-1}
            aria-selected={i === active}
            aria-current={row.current || undefined}
            className="file-nav-row"
            style={row.depth ? { paddingLeft: 8 + row.depth * 16 } : undefined}
            onClick={row.onPick}
          >
            {row.badge && <span className="file-nav-badge">{row.badge}</span>}
            <span className="file-nav-name">{row.name}</span>
            {row.detail !== undefined && <span className="file-nav-detail">{row.detail}</span>}
            {row.meta && <span className="file-nav-meta">{row.meta}</span>}
          </button>
        ))}
      </div>
      {shown.length === 0 && empty && <div className="file-nav-note">{empty}</div>}
      {note && <div className="file-nav-note">{note}</div>}
    </div>
  );
}
