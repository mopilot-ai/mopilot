// The thread sidebar: its header (Search, and a menu with All projects, Code Review and Activity view), the app rows (./sidebar/SidebarNav), Pinned, the Projects list, Recents and the account footer; the project groups, rows and lists are in ./sidebar.
import { selectLocalProject } from '../../store/localProjectDraft';
import { useShortcutHint } from '../../session/shortcutHints';
import { useEffect, useRef, useState } from 'react';
import { launchMark } from '../../lib/launchMarks';
import { familiesOf } from '../../lib/sidebarFamilyIndex';
import { useFamilyLineage } from '../../session/harness/claude/desktopLineage';
import { machineProjectCollapsed } from '../../lib/machineProject';
import { SidebarShortcutContext, useSidebarShortcutHints } from '../../session/sidebarShortcuts';
import { Collapse } from '../ui/Presence';
import { useStore, set as setState, toast, setPrefs, get as getState } from '../../store/core';
import { DEFAULT_PREFS } from '../../store/types';
import { navigate } from '../../store/panes';
import { moveProject, createProject } from '../../store/projects';
import { MigrationBanner } from './MigrationBanner';
import { PhoneBanner } from './PhoneBanner';
import { SignedOutBanner } from './SignedOutBanner';
import { MoreChats } from './MoreChats';
import { native } from '../../lib/native';
import { openClone } from '../../store/cloneDialog';
import { useFlag } from '../../lib/flags';
import { Menu, MenuItem, MenuSeparator, Tooltip, useAnchor } from '../ui/Popover';
import {
  ChevronDown,
  Search,
  SquarePen,
  Archive,
  Plus,
  Settings,
  FolderPlus,
  Folder,
  CircleDot,
  GitPullRequestArrow,
  Inbox,
  GitBranch,
} from '../ui/icons';
import {
  EMPTY_IDS,
  LIST_ORDER,
  PINNED_ORDER,
  RECENTS_ORDER,
  type ProjectGroupData,
  type ReorderChat,
  groupKey,
  movedTo,
  sortManual,
  useProjectGroups,
} from './projectGroups';
import { ProjectGroup } from './ProjectGroup';
import { SidebarOptions } from './SidebarSections';
import { ChatSections, useChatDrop } from './ChatSections';
import { useChatSections } from './useChatSections';
import { sectionKey, sectionOfKey } from '../../lib/chatSections';
import { fileDragged } from '../../session/sectionActions';
import { CloudSection, OneList, PinnedSection, RecentsSection, newStandaloneChat } from './ChatLists';
import { ActivityMark, PrioritySection } from './PrioritySection';
import { SidebarNav } from './SidebarNav';
import { MachineGroups } from './MachineGroups';
import { useSidebarOrganize } from './useSidebarOrganize';
import { SidebarFooter } from './SidebarFooter';
import { LowResourceLine } from './LowResourceLine';
import { mergeProjectRows, projectRows } from './projectRows';
import { focusedChat } from '../../store/split';
import { isOwnChat } from '../../lib/botChats';
import { SnoozedSection } from './SnoozedSection';
import { SnoozePicker } from './SnoozePicker';
import { AbsentChats, useAbsentChats } from '../../session/listedChats';
export { useProjectGroups, type ProjectGroupData } from './projectGroups';
export { ThreadRow, ThreadMenu } from './ThreadRow';

export function Sidebar({ leaving = false, width }: { leaving?: boolean; width: number }) {
  const sidebarRef = useRef<HTMLElement>(null);
  const hints = useSidebarShortcutHints(sidebarRef);
  const shortcut = useShortcutHint();
  // `groups` keeps the unlisted ones in their places, so a drag moves a project past them without moving them;
  // `homeKey` is the home page's row, the one marked current there
  const { groups, listed, recents, homeKey, cloud, machineKeyOf } = useProjectGroups(true);
  // the launch timeline: the sidebar's first frame, and the first frame with a chat in a project
  useEffect(() => {
    launchMark('sidebar:firstFrame', listed.length, true);
    if (listed.some((g) => g.threads.length)) launchMark('sidebar:firstChats', listed.filter((g) => g.threads.length).length, true);
  }, [listed]);
  // a filed chat leaves its project and Recents for its section; the projects in a section leave the Projects list
  const split = useChatSections(listed, recents);
  const unfile = useChatDrop(null);
  const manualPrefs = () => {
    const prefs = getState().prefs;
    if (prefs.chatSort === 'manual') return { chatOrder: prefs.chatOrder };
    const orderBy = (prefs.chatSort ?? DEFAULT_PREFS.chatSort) === 'created' ? 'created' : 'activity';
    // The same family roots the one-list view draws: a newer child lifts its head.
    const roots = familiesOf(lineage, threadOrder, threads, momoChats, botChats, orderBy, rewoundAt, absent).roots;
    const rank = new Map(roots.map((id, i) => [id, i]));
    const rows = groups.flatMap((g) => projectRows(g.threads, g.cloudTasks));
    // Every project row is one of the family roots computed above.
    const chats = rows.filter((row) => row.kind === 'chat').sort((a, b) => rank.get(a.thread.id)! - rank.get(b.thread.id)!);
    const listRows = mergeProjectRows([...chats, ...rows.filter((row) => row.kind === 'cloud')], orderBy);
    return {
      chatOrder: {
        ...prefs.chatOrder,
        // Keep the order the list shows now, whichever chat sort is active.
        ...Object.fromEntries(
          groups.map((g) => [groupKey(g), mergeProjectRows(projectRows(g.threads, g.cloudTasks), orderBy).map((row) => row.key)]),
        ),
        [RECENTS_ORDER]: recents.map((t) => t.id),
        [PINNED_ORDER]: pinnedThreads.map((t) => t.id),
        [LIST_ORDER]: listRows.map((row) => row.key),
        ...Object.fromEntries(split.views.map((view) => [sectionKey(view.section.id), view.chats.map((t) => t.id)])),
      },
    };
  };
  const reorderChat: ReorderChat = (key, ids, from, target, after) => {
    // let go on a row of another home, the chat moves there instead; Pinned takes nothing in
    if (key !== PINNED_ORDER && fileDragged(from, sectionOfKey(key))) return;
    const next = movedTo(ids, from, target, after);
    if (!next) return;
    const snapshot = manualPrefs();
    setPrefs({
      ...snapshot,
      chatSort: 'manual',
      chatOrder: { ...snapshot.chatOrder, [key]: next },
    });
  };
  const reorderProject = (from: string, target: string, after: boolean) => {
    const next = movedTo(groups.map(groupKey), from, target, after);
    if (!next) return;
    const prefs = getState().prefs;
    setPrefs({
      projectSort: 'custom',
      sidebarProjectOrder: [...next, ...(prefs.sidebarProjectOrder ?? []).filter((key) => !next.includes(key))],
    });
    if (prefs.projectSort !== 'custom') toast('Project order set to Custom');
    const source = groups.find((g) => groupKey(g) === from);
    if (source?.id) {
      const savedOrder = next.filter((key) => groups.some((g) => g.id === key));
      void moveProject(source.id, savedOrder[savedOrder.indexOf(source.id) + 1] ?? null);
    }
  };
  const collapsed = useStore((s) => s.collapsedProjects);
  const organize = useSidebarOrganize();
  const revealed = useStore((s) => s.revealedChats);
  const pinned = useStore((s) => s.pinned);
  const threads = useStore((s) => s.threads);
  const threadOrder = useStore((s) => s.threadOrder);
  const rewoundAt = useStore((s) => s.chatRewoundAt);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const lineage = useFamilyLineage();
  const absent = useAbsentChats(lineage);
  const manual = useStore((s) => s.prefs.chatSort === 'manual');
  const pinnedOrder = useStore((s) => s.prefs.chatOrder[PINNED_ORDER] ?? EMPTY_IDS);
  const header = useAnchor();
  const issuesPage = useFlag('shared.codeHost.pages');
  const [projectsCollapsed, setProjectsCollapsed] = useState(false);
  const activityView = useStore((s) => s.activityView);

  // the focused pane's chat is the selected row
  const activeThread = useStore(focusedChat);
  const pinnedThreads = Object.keys(pinned)
    .filter((id) => pinned[id] && threads[id] && !isOwnChat(momoChats, botChats, id) && !absent.has(id))
    .map((id) => threads[id]);
  if (manual) sortManual(pinnedThreads, pinnedOrder, (t) => t.id);

  const addFolder = async () => {
    const p = await native.dialog.openFolder();
    if (p) {
      const id = await createProject(p);
      if (id) selectLocalProject(id);
      navigate({ name: 'home', cwd: p });
    }
  };

  const renderProject = (g: ProjectGroupData, reorder = reorderChat) => (
    <ProjectGroup
      key={groupKey(g)}
      group={g}
      reorderChat={reorder}
      reorderProject={reorderProject}
      collapsed={
        collapsed[groupKey(g)] ??
        (g.repository ? collapsed[`repo:${g.repository}`] : undefined) ??
        (!!g.machine && machineProjectCollapsed(collapsed, groupKey(g), machineKeyOf))
      }
      revealed={revealed[groupKey(g)] ?? 0}
      activeThread={activeThread}
      activeHome={homeKey === groupKey(g)}
    />
  );

  const sidebar = (
    <aside ref={sidebarRef} className={`sidebar thread-sidebar ${leaving ? 'leaving' : ''} ${width === 0 ? 'drag-hidden' : ''}`}>
      <div className="sidebar-header">
        <button ref={header.ref} className="sidebar-title" onClick={header.toggle}>
          <span>MoPilot</span>
          <ChevronDown size={14} strokeWidth={2} />
        </button>
        <div className="sidebar-header-actions">
          <Tooltip label="Search" shortcut={shortcut('command-menu')}>
            <button type="button" className="icon-btn" onClick={() => setState({ searchOpen: true })} aria-label="Search">
              <Search size={16} strokeWidth={1.7} />
            </button>
          </Tooltip>
        </div>
      </div>

      <MigrationBanner />
      <SignedOutBanner />
      <PhoneBanner />
      <div className="sidebar-scroll">
        {/* the one-list and activity views draw no project rows: there New chat is the home page's current entry */}
        <SidebarNav homeRow={homeKey !== null && organize === 'project' && !activityView} />

        {activityView && <PrioritySection />}
        {!activityView && pinnedThreads.length > 0 && (
          <PinnedSection activeThread={activeThread} list={pinnedThreads} reorderChat={reorderChat} />
        )}

        {!activityView && (
          <ChatSections
            views={split.views}
            chatsOnly={organize !== 'project'}
            activeThread={activeThread}
            reorderChat={reorderChat}
            renderProject={renderProject}
          />
        )}

        {!activityView && (
          <>
            <div className={`sidebar-section ${unfile.over ? 'drag-over' : ''}`} {...unfile.drop}>
              <div className="side-label-row">
                <button className="side-label with-chevron" onClick={() => setProjectsCollapsed((c) => !c)}>
                  {organize === 'machine' ? 'Machines' : 'Projects'}
                  <ChevronDown size={12} strokeWidth={2} className={projectsCollapsed ? 'rot-90' : ''} />
                </button>
                <div className="side-label-actions">
                  <SidebarOptions />
                  <Tooltip label="Add new project">
                    <button className="icon-btn sm" onClick={addFolder} aria-label="Add new project">
                      <FolderPlus size={14} strokeWidth={1.7} />
                    </button>
                  </Tooltip>
                </div>
              </div>
              <Collapse open={!projectsCollapsed} className="side-collapse">
                {organize === 'list' && <OneList groups={split.listed} activeThread={activeThread} reorderChat={reorderChat} />}
                {organize === 'machine' && <MachineGroups activeThread={activeThread} />}
                {organize === 'project' && <div>{split.loose.map((g) => renderProject(g))}</div>}
                {/* nothing saved yet: with a saved project, the home page lists its own (homeKey) */}
                {organize !== 'machine' && listed.length === 0 && !groups.some((g) => g.saved) && (
                  <>
                    <button className="side-row muted" onClick={addFolder}>
                      <span className="side-row-icon">
                        <Plus size={16} strokeWidth={1.7} />
                      </span>
                      <span className="side-row-label">Add a project folder</span>
                    </button>
                    <button className="side-row muted" onClick={() => openClone()}>
                      <span className="side-row-icon">
                        <GitBranch size={16} strokeWidth={1.7} />
                      </span>
                      <span className="side-row-label">Clone a repository</span>
                    </button>
                  </>
                )}
              </Collapse>
            </div>
            {organize !== 'machine' && (
              <RecentsSection activeThread={activeThread} list={split.recents} groups={split.listed} reorderChat={reorderChat} />
            )}
            <CloudSection tasks={cloud} />
            <SnoozedSection activeThread={activeThread} />
            <MoreChats />
          </>
        )}
      </div>
      <LowResourceLine />
      <SidebarFooter />
      <SnoozePicker />

      <Menu anchor={header.anchor} open={header.open} onClose={header.close} placement="bottom-start" width={240}>
        <MenuItem icon={<SquarePen size={15} />} shortcut={shortcut('new-chat')} onSelect={newStandaloneChat}>
          New chat
        </MenuItem>
        <MenuItem icon={<FolderPlus size={15} />} shortcut={shortcut('open-folder')} onSelect={addFolder}>
          Open folder…
        </MenuItem>
        <MenuSeparator />
        {/* the app pages the nav rows leave out, and the activity view with the count of chats that need the person */}
        <MenuItem icon={<Folder size={15} />} onSelect={() => navigate({ name: 'projects' })}>
          All projects
        </MenuItem>
        <MenuItem icon={<GitPullRequestArrow size={15} />} onSelect={() => navigate({ name: 'review' })}>
          Code Review
        </MenuItem>
        {issuesPage && (
          <MenuItem icon={<CircleDot size={15} />} onSelect={() => navigate({ name: 'issues' })}>
            Issues
          </MenuItem>
        )}
        <MenuItem
          icon={<Inbox size={15} />}
          shortcut={shortcut('toggle-activity')}
          checked={activityView}
          hint={<ActivityMark />}
          onSelect={() => setState({ activityView: !activityView })}
        >
          Activity view
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Archive size={15} />} onSelect={() => navigate({ name: 'settings', section: 'archived' })}>
          Archived chats
        </MenuItem>
        <MenuItem icon={<Settings size={15} />} shortcut={shortcut('settings')} onSelect={() => navigate({ name: 'settings' })}>
          Settings
        </MenuItem>
      </Menu>
    </aside>
  );
  return (
    <SidebarShortcutContext.Provider value={hints}>
      <AbsentChats.Provider value={absent}>{sidebar}</AbsentChats.Provider>
    </SidebarShortcutContext.Provider>
  );
}
