// The sidebar's chat lists beside the projects: Pinned, Recents, the activity view's Priority, Codex Cloud tasks, and every project chat in one list.
import { useContext } from 'react';
import { AbsentChats, useLeftOutListed } from '../../session/listedChats';
import { activeCloudTask } from '../../store/route';
import { Fragment, useCallback, useRef, useState } from 'react';
import { Collapse } from '../ui/Presence';
import { useStore, set as setState } from '../../store/core';
import { navigate } from '../../store/panes';
import { clearNewChatProject } from '../../store/chats';
import { Tooltip } from '../ui/Popover';
export { PrioritySection, SNIPPET_SOURCE_CHARS, lastAgentText } from './PrioritySection';
import { SquarePen } from '../ui/icons';
import { DEFAULT_PREFS, type Thread } from '../../store/types';
import {
  EMPTY_IDS,
  LIST_ORDER,
  PINNED_ORDER,
  type ProjectGroupData,
  RECENTS_ORDER,
  type ReorderChat,
  groupKey,
  sortManual,
} from './projectGroups';
import { DraggableChat, ThreadRow } from './ThreadRow';
import { useChatDrop } from './ChatSections';
import { CloudTaskRow, cloudRunning } from './CloudTaskRow';
import { mergeProjectRows, projectRows, sortProjectRows } from './projectRows';
import type { CloudTask } from '../../lib/native';
import { ChildRows } from './ChildRows';
import { HiddenMachinesNote } from './HiddenMachines';
import { useFoldedList } from './WindowFoot';
import { useRequiredChats } from './useRequiredChats';
import { familiesOf } from '../../lib/sidebarFamilyIndex';
import { useFamilyLineage } from '../../session/harness/claude/desktopLineage';
import { useChatStarts } from '../../lib/chatStarts';
import { StartingChatRows } from './StartingChatRows';
import { useLoadingEmpty } from '../../store/sidebarSnapshot';

/** The top New chat uses the last Run on choice and starts outside any local project. */
export const newStandaloneChat = () => {
  clearNewChatProject(true);
  navigate({ name: 'home' });
};

/** Codex Cloud tasks, shown once the account has any. */
export function CloudSection({ tasks }: { tasks: CloudTask[] }) {
  const selected = useStore(activeCloudTask);
  const { visible, foot } = useFoldedList(tasks, 8, (task) => task.id === selected || cloudRunning(task), 'Cloud');
  if (!tasks.length) return null;
  return (
    <div className="sidebar-section">
      <div className="side-label-row">
        <span className="side-label">Cloud</span>
      </div>
      {visible.map((task) => (
        <CloudTaskRow key={task.id} task={task} />
      ))}
      {foot}
    </div>
  );
}

const noneOpen = () => false;

/** Pinned chats: the first 20, then Show more. A pinned chat also shows in its project or Recents, which reach the open one. */
export function PinnedSection({
  activeThread,
  list,
  reorderChat,
}: {
  activeThread: string | null;
  list: Thread[];
  reorderChat: ReorderChat;
}) {
  const { visible, foot } = useFoldedList(list, 20, noneOpen, 'Pinned');
  return (
    <div className="sidebar-section">
      <div className="side-label">Pinned</div>
      {visible.map((t) => (
        <DraggableChat key={t.id} id={t.id} orderKey={PINNED_ORDER} ids={list.map((t) => t.id)} reorder={reorderChat}>
          <ThreadRow thread={t} active={t.id === activeThread} />
        </DraggableChat>
      ))}
      {foot}
    </div>
  );
}

export function RecentsSection({
  activeThread,
  list,
  groups,
  reorderChat,
}: {
  activeThread: string | null;
  list: Thread[];
  groups: ProjectGroupData[];
  reorderChat: ReorderChat;
}) {
  const starting = useChatStarts();
  const [collapsed, setCollapsed] = useState(false);
  const unfile = useChatDrop(null);
  const loading = useLoadingEmpty();
  const empty = list.length === 0 && starting.length === 0;
  const hidden = useLeftOutListed(useFamilyLineage(), empty).size > 0;
  // A project's list reaches its required chats; Recents owns only families with no listed project.
  const grouped = new Set(groups.flatMap((g) => g.threads.map((t) => t.id)));
  const required = useRequiredChats(
    list.filter((t) => !grouped.has(t.id)),
    activeThread,
  );
  const { visible, foot } = useFoldedList(list, 5, (t) => required.has(t.id), 'Recents');
  // one callback for every row, so a memoized row re-renders only when its own chat or `active` does
  const groupsNow = useRef(groups);
  groupsNow.current = groups;
  const openChat = useCallback((id: string) => {
    const g = groupsNow.current.find((g) => g.threads.some((chat) => chat.id === id));
    // unfold the project: its list stretches to show the open chat, without showing every chat
    if (g) setState((s) => ({ collapsedProjects: { ...s.collapsedProjects, [groupKey(g)]: false } }));
  }, []);
  return (
    <div className={`sidebar-section ${unfile.over ? 'drag-over' : ''}`} data-shortcut-recents {...unfile.drop}>
      <div className="side-label-row">
        <button className="side-label" onClick={() => setCollapsed((c) => !c)}>
          Recents
        </button>
        <div className="side-label-actions">
          <Tooltip label="New chat">
            <button className="icon-btn sm" onClick={newStandaloneChat} aria-label="New chat">
              <SquarePen size={14} strokeWidth={1.7} />
            </button>
          </Tooltip>
        </div>
      </div>
      <Collapse open={!collapsed} className="side-collapse">
        <StartingChatRows entries={starting} />
        {empty &&
          (hidden ? <HiddenMachinesNote /> : <div className="side-row empty-note recents">{loading ? 'Loading…' : 'No chats'}</div>)}
        {visible.map((t) => (
          <Fragment key={t.id}>
            <DraggableChat id={t.id} orderKey={RECENTS_ORDER} ids={list.map((t) => t.id)} reorder={reorderChat}>
              <ThreadRow thread={t} active={t.id === activeThread} onOpen={openChat} nestedView="recents" />
            </DraggableChat>
            <ChildRows parentId={t.id} activeThread={activeThread} view="recents" />
          </Fragment>
        ))}
        {foot}
      </Collapse>
    </div>
  );
}

/** "In one list": project chats in date or manual order. */
export function OneList({
  groups,
  activeThread,
  reorderChat,
}: {
  groups: ProjectGroupData[];
  activeThread: string | null;
  reorderChat: ReorderChat;
}) {
  const v = useFamilyLineage();
  const absent = useContext(AbsentChats);
  const threads = useStore((s) => s.threads);
  const rewoundAt = useStore((s) => s.chatRewoundAt);
  const listed = useStore((s) => s.threadOrder);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const chatSort = useStore((s) => s.prefs.chatSort ?? DEFAULT_PREFS.chatSort);
  const manual = chatSort === 'manual';
  // Manual order keeps the stored list; the other modes sort it here, as the project lists do.
  const orderBy = manual ? 'listed' : chatSort === 'created' ? 'created' : 'activity';
  const roots = familiesOf(v, listed, threads, momoChats, botChats, orderBy, rewoundAt, absent).roots;
  const rank = new Map(roots.map((id, i) => [id, i]));
  const all = groups.flatMap((g) => g.threads.map((t) => ({ t, project: g.name }))).sort((a, b) => rank.get(a.t.id)! - rank.get(b.t.id)!);
  const order = useStore((s) => s.prefs.chatOrder[LIST_ORDER] ?? EMPTY_IDS);
  if (manual) sortManual(all, order, (x) => x.t.id);
  const required = useRequiredChats(
    all.map((x) => x.t),
    activeThread,
  );
  const tasks = groups.flatMap((g) => g.cloudTasks ?? []);
  const rows = projectRows(
    all.map((entry) => entry.t),
    tasks,
  );
  const mixed = manual ? sortProjectRows(rows, order) : mergeProjectRows(rows, chatSort === 'created' ? 'created' : 'activity');
  const selected = useStore(activeCloudTask);
  const { visible: shown, foot } = useFoldedList(
    mixed,
    20,
    (row) => (row.kind === 'chat' ? required.has(row.key) : row.task.id === selected || cloudRunning(row.task)),
    'Projects',
  );
  return (
    <>
      <StartingChatRows entries={groups.flatMap((g) => g.starting ?? [])} />
      {shown.map((row) =>
        row.kind === 'cloud' ? (
          <DraggableChat key={row.key} id={row.key} orderKey={LIST_ORDER} ids={mixed.map((entry) => entry.key)} reorder={reorderChat}>
            <CloudTaskRow task={row.task} />
          </DraggableChat>
        ) : (
          <Fragment key={row.key}>
            <DraggableChat id={row.key} orderKey={LIST_ORDER} ids={mixed.map((entry) => entry.key)} reorder={reorderChat}>
              <ThreadRow thread={row.thread} active={row.key === activeThread} nestedView="list" />
            </DraggableChat>
            <ChildRows parentId={row.key} activeThread={activeThread} view="list" />
          </Fragment>
        ),
      )}
      {foot}
    </>
  );
}
