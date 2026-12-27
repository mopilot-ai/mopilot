// The "Mute notifications" / "Unmute notifications" item of a chat's, a project's and a machine's own menu (prefs.notifyMuted, shared/notifyMute.mjs).
import { Bell, BellOff } from 'lucide-react';
import { MenuItem } from '../ui/Popover';
import { get, setPrefs, threadTitle, useStore } from '../../store/core';
import { muteFolderKey, projectMuted, withMutedEntry, withMutedProject, type MutedProject } from '../../../shared/notifyMute.mjs';
import type { ProjectGroupData } from './projectGroups';

type MuteGroup = Pick<ProjectGroupData, 'id' | 'name' | 'path' | 'projectIds' | 'machine' | 'machineFolders'>;

const label = (muted: boolean) => (muted ? 'Unmute notifications' : 'Mute notifications');

/** A sidebar project as a mute keeps it: every saved id it goes by and the folders it stands for, so a rename keeps it. */
export function mutedProjectOf(group: MuteGroup): MutedProject {
  const machine = group.machine?.id;
  const ids = group.projectIds ?? (group.id ? [group.id] : []);
  const folders = [group.path, ...(group.machineFolders ?? [])].filter(Boolean).map((f) => muteFolderKey(f, machine));
  return { name: group.name, ids, folders: [...new Set(folders)] };
}

export function ChatMuteItem({ chatId }: { chatId: string }) {
  const muted = useStore((s) => Object.hasOwn(s.prefs.notifyMuted?.chats ?? {}, chatId));
  const toggle = () =>
    setPrefs({
      notifyMuted: withMutedEntry(get().prefs.notifyMuted, 'chats', chatId, muted ? null : threadTitle(get().threads[chatId])),
    });
  return <MenuItem onSelect={toggle}>{label(muted)}</MenuItem>;
}

export function ProjectMuteItem({ group, icon = false }: { group: MuteGroup; icon?: boolean }) {
  const project = mutedProjectOf(group);
  const muted = useStore((s) => projectMuted(s.prefs.notifyMuted, project));
  const Icon = muted ? Bell : BellOff;
  return (
    <MenuItem
      icon={icon ? <Icon size={15} /> : undefined}
      onSelect={() => setPrefs({ notifyMuted: withMutedProject(get().prefs.notifyMuted, project, !muted) })}
    >
      {label(muted)}
    </MenuItem>
  );
}

export function MachineMuteItem({ machineId, name, icon = false }: { machineId: string; name: string; icon?: boolean }) {
  const muted = useStore((s) => Object.hasOwn(s.prefs.notifyMuted?.machines ?? {}, machineId));
  const Icon = muted ? Bell : BellOff;
  return (
    <MenuItem
      icon={icon ? <Icon size={15} /> : undefined}
      onSelect={() => setPrefs({ notifyMuted: withMutedEntry(get().prefs.notifyMuted, 'machines', machineId, muted ? null : name) })}
    >
      {label(muted)}
    </MenuItem>
  );
}
