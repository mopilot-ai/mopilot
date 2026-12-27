// The project chooser for new chats: search, the project list, a new project and projectless chats.

import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/core';
import { selectLocalProject } from '../../store/localProjectDraft';
import { startWithoutProject } from '../../store/newChatDraft';
import { createProject, setNewChatHostFolder } from '../../store/projects';
import { native } from '../../lib/native';
import { openClone } from '../../store/cloneDialog';
import { Popover, type Placement } from '../ui/Popover';
import { Plus, X, Check, GitBranch, Laptop } from '../ui/icons';
import { HostFolderPicker } from './HostFolderPicker';
import { useHostAccess } from '../../lib/host';
import { useHostMachines } from '../../lib/hostMachines';
import { ProjectList } from './ProjectList';
import { draftTarget } from '../sidebar/homeTarget';

/** Project chooser used by the new-chat hero and context bar (search, list, new project, projectless). */
export function ProjectMenu({
  anchor,
  open,
  onClose,
  placement = 'top-start',
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  placement?: Placement;
}) {
  const projects = useStore((s) => s.savedProjects);
  const projectless = useStore((s) => s.newChatProjectId === 'none');
  const target = useStore(useShallow((s) => (open ? draftTarget(s) : null)));
  const projectId = target?.kind === 'project' ? target.id : null;
  const hostId = target?.kind === 'machine' && target.path ? target.id : null;
  // Host (closed alpha): the machines that are online can be browsed for the folder
  const hostAllowed = useHostAccess();
  const machines = useHostMachines().machines.filter((m) => m.status === 'online');
  const [browsing, setBrowsing] = useState<{ id: string; name: string; scope?: string } | null>(null);

  const choose = (id: string | 'none') => {
    if (id === 'none') startWithoutProject(true);
    else selectLocalProject(id);
    onClose();
  };
  const addNew = async () => {
    onClose();
    const p = await native.dialog.openFolder();
    if (!p) return;
    const id = await createProject(p);
    if (id) selectLocalProject(id);
  };

  return (
    <>
      <Popover anchor={anchor} open={open} onClose={onClose} placement={placement}>
        <div className="menu project-menu" style={{ width: 290 }}>
          <ProjectList projects={projects} open={open} checkedId={projectId} onChoose={(p) => choose(p.id)} />
          <div className="menu-sep" />
          {/* actions after the list: Tab reaches them from the search field */}
          <button type="button" className="menu-item" onClick={addNew}>
            <span className="menu-icon">
              <Plus size={16} strokeWidth={1.7} />
            </span>
            <span className="menu-label">New project</span>
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              onClose();
              openClone();
            }}
          >
            <span className="menu-icon">
              <GitBranch size={16} strokeWidth={1.7} />
            </span>
            <span className="menu-label">Clone a repository…</span>
          </button>
          {hostAllowed &&
            machines.map((m) => {
              const checked = m.id === hostId;
              return (
                <button
                  key={m.id}
                  type="button"
                  className="menu-item"
                  aria-current={checked}
                  onClick={() => {
                    onClose();
                    setBrowsing({ id: m.id, name: m.name, scope: m.repositoryScope });
                  }}
                >
                  <span className="menu-icon">
                    <Laptop size={16} strokeWidth={1.7} />
                  </span>
                  <span className="menu-label">Folder on {m.name}…</span>
                  <span className="menu-check">{checked ? <Check size={15} strokeWidth={2} /> : null}</span>
                </button>
              );
            })}
          <button type="button" className="menu-item" aria-pressed={projectless} onClick={() => choose('none')}>
            <span className="menu-icon">
              <X size={16} strokeWidth={1.7} />
            </span>
            <span className="menu-label">Don't work in a project</span>
            <span className="menu-check">{projectless ? <Check size={15} strokeWidth={2} /> : null}</span>
          </button>
        </div>
      </Popover>
      {browsing && (
        <HostFolderPicker
          hostId={browsing.id}
          name={browsing.name}
          onClose={() => setBrowsing(null)}
          onPick={(path) => {
            setNewChatHostFolder(browsing, path);
            setBrowsing(null);
          }}
        />
      )}
    </>
  );
}
