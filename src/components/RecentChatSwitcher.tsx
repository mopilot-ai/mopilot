// The recent-chats list shown while the switcher's modifier is held, and this window's record of the chats it visits.
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useStore, threadTitle, get } from '../store/core';
import { projectForThread } from '../store/projects';
import { deletionVisibility } from '../store/deletionVisibility';
import { focusedChat } from '../store/split';
import { navigate } from '../store/panes';
import { isOwnChat } from '../lib/botChats';
import { basename, chatFolder } from '../lib/paths';
import { projectlessFolderOf, type Thread } from '../store/types';
import type { SavedProject } from '../store/state';
import { inferWorktreeProject } from './sidebar/projectGroups';
import { useAbsentChats } from '../session/listedChats';
import { useFamilyLineage } from '../session/harness/claude/desktopLineage';
import { closeRecent, commitRecent, pickedRecent, switcherHost, useRecentSwitcher, visit } from '../lib/recentSwitcher';
import { ThreadActivityIndicator } from './sidebar/ThreadIndicators';

/** The project as the sidebar files the chat: none for one in the home folder or in its own scratch folder. */
function projectName(thread: Thread, projects: SavedProject[]) {
  const saved = projectForThread(thread, projects) ?? inferWorktreeProject(thread.cwd, projects);
  if (saved) return saved.name;
  const { home, prefs } = get();
  const folder = chatFolder(thread.cwd, home, projectlessFolderOf(prefs, home));
  return folder ? basename(folder) : '';
}

export function RecentChatSwitcher() {
  const absent = useAbsentChats(useFamilyLineage());
  const open = useStore((s) => focusedChat(s));
  const ids = useRecentSwitcher((s) => s.ids);
  const at = useRecentSwitcher((s) => s.at);
  const shown = useRecentSwitcher((s) => s.shown);
  const threads = useStore((s) => s.threads);
  const projects = useStore((s) => s.savedProjects);
  const titles = useStore((s) => s.chatInitialTitles);
  // read so that a chat archived while the list is open drops out of it
  useStore((s) => s.claudeArchived);

  const usable = (id: string) => {
    const s = get();
    const thread = s.threads[id];
    return (
      !!thread &&
      !thread.ephemeral &&
      !absent.has(id) &&
      !isOwnChat(s.momoChats, s.botChats, id) &&
      !deletionVisibility.has(id) &&
      typeof s.claudeArchived?.[id] !== 'number'
    );
  };
  useEffect(() => {
    switcherHost.current = {
      usable,
      current: () => focusedChat(get()),
      open: (id) => navigate({ name: 'thread', id }),
    };
  });
  useEffect(
    () => () => {
      closeRecent();
      switcherHost.current = null;
    },
    [],
  );
  useEffect(() => {
    if (open) visit(open);
  }, [open]);

  if (!ids || !shown) return null;
  const { live, picked } = pickedRecent(ids, at, usable);
  if (!picked) return null;
  // a child of the body, which the browser pane watches: its native page hides while the list is over it
  return createPortal(
    <div className="recent-switcher" role="listbox" aria-label="Recent chats">
      {live.map((id) => {
        const thread = threads[id];
        const project = projectName(thread, projects);
        return (
          <div
            key={id}
            role="option"
            aria-selected={id === picked}
            className="recent-switcher-row"
            // on a Mac a click with Control held arrives as a press and a context menu, never as a click
            onMouseDown={(e) => {
              e.preventDefault();
              commitRecent(id);
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="recent-switcher-title">{threadTitle(thread, titles)}</span>
            {project && <span className="recent-switcher-project">{project}</span>}
            <span className="recent-switcher-state">
              <ThreadActivityIndicator thread={thread} />
            </span>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
