// What an empty list says when the machine filter is why it is empty, with the way back.
import { useStore, setPrefs } from '../../store/core';
import { useLeftOutListed } from '../../session/listedChats';
import { machineOfChat, useHostChats } from '../../lib/hostChats';
import { samePath } from '../../lib/paths';
import { useFamilyLineage } from '../../session/harness/claude/desktopLineage';
import { projectForThread } from '../../store/projects';
import type { ProjectGroupData } from './projectGroups';

/** Whether the machine filter left out a chat this group would list; asked only of a group with nothing to show. */
export function useHiddenHere(group: ProjectGroupData, empty: boolean): boolean {
  const out = useLeftOutListed(useFamilyLineage(), empty);
  const { owners, status, answered } = useHostChats();
  return useStore((s) => {
    const ids = [group.id, ...(group.projectIds ?? [])];
    return [...out].some((id) => {
      const t = s.threads[id];
      const machine = machineOfChat({ owners, status, answered }, id);
      if (machine) return machine === group.machine?.id && !!group.machineFolders?.has(t.cwd);
      if (group.machine) return false;
      // as useProjectGroups places it: by its project, else by the repository its worktree was made of
      const worktreeOf = s.worktreeOf[id];
      const project =
        projectForThread(t, s.savedProjects) ??
        (worktreeOf ? s.savedProjects.find((p) => p.roots.some((r) => samePath(r.path, worktreeOf))) : undefined);
      // a folder group is no saved project: it goes by its path
      return project ? ids.includes(project.id) : !group.id && samePath(t.cwd, group.path);
    });
  });
}

export function HiddenMachinesNote() {
  return (
    <div className="side-row empty-note recents hidden-machines-note">
      Chats are hidden
      <button type="button" className="link-btn" onClick={() => setPrefs({ hiddenMachines: [] })}>
        Show all
      </button>
    </div>
  );
}
