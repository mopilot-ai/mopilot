// A new chat on the Mac in any folder, for a Mac that offers it (folders.list): the folder picked instead of a project, and the folders picked lately on each computer, kept in memory and forgotten with the account.
import { useState } from 'react';
import type { Capabilities } from './client';

/** How many lately picked folders each computer keeps. */
export const RECENT_FOLDERS = 5;
const recent = new Map<string, string[]>();
export const recentFolders = (pairId: string | null): string[] => recent.get(pairId ?? '') ?? [];
export const rememberMacFolder = (pairId: string | null, folder: string) =>
  void recent.set(pairId ?? '', [folder, ...recentFolders(pairId).filter((f) => f !== folder)].slice(0, RECENT_FOLDERS));
export const forgetMacFolders = () => recent.clear();

export function useMacFolder(
  caps: Capabilities | null,
  pairId: string | null,
  setProject: (id: string | null) => void,
  setWorktree: (on: boolean) => void,
) {
  const [picked, setPicked] = useState<string | null>(null);
  // only a Mac that lists the method: one with the picker off, or an older one, offers the projects alone
  const offered = caps?.methods?.has('folders.list') === true;
  return {
    offered,
    folder: offered ? picked : null,
    /** A folder replaces a project, and a worktree with it. */
    pick(path: string) {
      rememberMacFolder(pairId, path);
      setPicked(path);
      setProject(null);
      setWorktree(false);
    },
    pickProject(id: string | null) {
      setPicked(null);
      setProject(id);
    },
  };
}
