// The project picker's search field and list of saved projects, for a new chat's chooser and for moving a chat.
import { useEffect, useRef, useState } from 'react';
import type { SavedProject } from '../../store/state';
import { basename } from '../../lib/paths';
import { Search, Folder, Check } from '../ui/icons';
import { MenuRow, useListbox } from '../ui/MenuList';
import { ProjectMark } from '../sidebar/ProjectMark';

export function ProjectList({
  projects,
  open,
  checkedId,
  onChoose,
}: {
  projects: SavedProject[];
  /** opening starts again with an empty search and the field focused */
  open: boolean;
  checkedId: string | null;
  onChoose: (project: SavedProject) => void;
}) {
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const list = projects.filter(
    (p) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || p.roots[0]?.path.toLowerCase().includes(q.toLowerCase()),
  );
  const box = useListbox(list.length, (i) => onChoose(list[i]));
  const { setIndex } = box;
  useEffect(() => {
    if (open) {
      setQ('');
      setIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, setIndex]);
  return (
    <>
      <div className="menu-search">
        <Search size={15} strokeWidth={1.7} />
        <input
          ref={inputRef}
          placeholder="Search projects"
          aria-label="Search projects"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setIndex(0);
          }}
          {...box.field}
        />
      </div>
      <div className="menu-sep" />
      <div className="menu-scroll" id={box.listId} role="listbox" aria-label="Projects">
        {list.map((p, i) => {
          const folder = basename(p.roots[0]?.path ?? '');
          const checked = checkedId === p.id;
          return (
            <MenuRow
              key={p.id}
              className={i === box.index ? 'kbd-active' : ''}
              {...box.option(i)}
              aria-selected={checked}
              onClick={() => onChoose(p)}
            >
              <span className="menu-icon">
                <ProjectMark ids={[p.id]} name={p.name} fallback={<Folder size={16} strokeWidth={1.7} />} />
              </span>
              <span className="menu-label">
                <span className="menu-title">
                  {p.name}
                  {folder && folder !== p.name && <span className="menu-inline-desc"> {folder}</span>}
                </span>
              </span>
              <span className="menu-check">{checked ? <Check size={15} strokeWidth={2} /> : null}</span>
            </MenuRow>
          );
        })}
        {list.length === 0 && <div className="menu-empty">No projects</div>}
      </div>
    </>
  );
}
