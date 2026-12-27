// The sidebar's sections between Pinned and Projects: each header, its chats and its projects, and the drop targets that file chats.
import { Fragment, useState, type DragEvent, type ReactNode } from 'react';
import { useStore, set as setState } from '../../store/core';
import { sectionKey, sectionOfChat, type SidebarSection } from '../../lib/chatSections';
import type { SectionView } from './useChatSections';
import { cancelOnEscape, isEnter, onActivate } from '../../lib/focus';
import { familiesOf } from '../../lib/sidebarFamilyIndex';
import { useFamilyLineage } from '../../session/harness/claude/desktopLineage';
import {
  draggedChats,
  fileChats,
  fileDragged,
  placeSection,
  removeSection,
  renameSection,
  renameSectionNow,
  type SectionRename,
} from '../../session/sectionActions';
import type { AppState } from '../../store/state';
import { Menu, MenuItem, useAnchor } from '../ui/Popover';
import { Collapse } from '../ui/Presence';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Ellipsis, Pencil, X } from '../ui/icons';
import { groupKey, type ProjectGroupData, type ReorderChat } from './projectGroups';
import { DraggableChat, ThreadRow } from './ThreadRow';
import { ChildRows } from './ChildRows';
import { useFoldedList } from './WindowFoot';
import { useRequiredChats } from './useRequiredChats';
import { useGroupUrgency } from './useGroupUrgency';
import { ProjectUrgencyMark } from './TriageMarks';

const CHAT = 'text/x-codex-thread';
const SECTION = 'text/x-mopilot-section';

/**
 * Where a dragged chat can be let go: into a section, or with null back to its own project or Recents. A project or a
 * heading is such a place; a chat row handles its own drop.
 */
export function useChatDrop(sectionId: string | null) {
  const [over, setOver] = useState(false);
  // with nothing filed there is nothing to take out: a project or Recents takes no chat, as before there were sections
  const takes = useStore(
    (s) =>
      sectionId !== null || Object.keys(s.chatSection ?? {}).some((id) => sectionOfChat(s.prefs.sidebarSections ?? [], s.chatSection!, id)),
  );
  return {
    over,
    drop: {
      onDragOver: (e: DragEvent) => {
        if (!takes || !e.dataTransfer.types.includes(CHAT)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      // also when a row inside takes the drop and stops it there
      onDropCapture: () => setOver(false),
      onDrop: (e: DragEvent) => {
        const id = e.dataTransfer.getData(CHAT);
        if (!id || !takes) return;
        e.preventDefault();
        e.stopPropagation();
        fileChats(draggedChats(id), sectionId);
      },
    },
  };
}

export function ChatSections({
  views,
  chatsOnly,
  activeThread,
  reorderChat,
  renderProject,
}: {
  views: SectionView[];
  /** "In one list" and "By machine" draw no projects, so a section that holds only projects is left out */
  chatsOnly: boolean;
  activeThread: string | null;
  reorderChat: ReorderChat;
  /** a project of a section is drawn with the section's own drop rule for its chat rows */
  renderProject: (group: ProjectGroupData, reorder?: ReorderChat) => ReactNode;
}) {
  const shown = chatsOnly ? views.filter((v) => v.chats.length || !v.holdsProjects) : views;
  if (!shown.length) return null;
  return (
    <div className="sidebar-section chat-sections">
      {shown.map((view, at) => (
        <Section
          key={view.section.id}
          view={view}
          // Move up and down step over the sections on screen: one left out here would take the move and show nothing
          previous={shown[at - 1]?.section.id}
          next={shown[at + 1]?.section.id}
          projects={chatsOnly ? [] : view.projects}
          activeThread={activeThread}
          reorderChat={reorderChat}
          renderProject={renderProject}
        />
      ))}
    </div>
  );
}

function Section({
  view: { section, chats },
  previous,
  next,
  projects,
  activeThread,
  reorderChat,
  renderProject,
}: {
  view: SectionView;
  previous?: string;
  next?: string;
  projects: ProjectGroupData[];
  activeThread: string | null;
  reorderChat: ReorderChat;
  renderProject: (group: ProjectGroupData, reorder?: ReorderChat) => ReactNode;
}) {
  const key = sectionKey(section.id);
  const collapsed = useStore((s) => !!s.collapsedProjects[key]);
  const lineage = useFamilyLineage();
  const threads = useStore((s) => s.threads);
  const listed = useStore((s) => s.threadOrder);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const descendants = familiesOf(lineage, listed, threads, momoChats, botChats, 'listed').descendants;
  const own = [...chats, ...projects.flatMap((g) => g.threads)];
  // a folded header says what its chats, their nested sessions and its projects' chats hide
  const nested = [...descendants]
    .filter(([head]) => own.some((t) => t.id === head))
    .flatMap(([, kids]) => kids)
    .map((id) => threads[id]);
  const urgency = useGroupUrgency([...own, ...nested], collapsed);
  const required = useRequiredChats(chats, activeThread);
  const { visible, foot } = useFoldedList(chats, 20, (t) => required.has(t.id), section.name);
  const ids = chats.map((t) => t.id);
  const { over, drop } = useChatDrop(section.id);
  // a chat from elsewhere let go on a project's chat row is filed here; the project's own only change places
  const inProject: ReorderChat = (orderKey, projectIds, from, target, after) => {
    if (draggedChats(from).every((id) => projectIds.includes(id))) reorderChat(orderKey, projectIds, from, target, after);
    else fileDragged(from, section.id);
  };
  return (
    <div className={`chat-section ${over ? 'drag-over' : ''}`} data-sidebar-section={section.id} {...drop}>
      <SectionHeader
        section={section}
        collapsed={collapsed}
        count={own.length}
        mark={collapsed && <ProjectUrgencyMark urgency={urgency} />}
        previous={previous}
        next={next}
      />
      <Collapse open={!collapsed} className="side-collapse">
        {!chats.length && !projects.length && <div className="side-row empty-note">Drag chats here</div>}
        {visible.map((t) => (
          <Fragment key={t.id}>
            <DraggableChat id={t.id} orderKey={key} ids={ids} reorder={reorderChat}>
              <ThreadRow thread={t} active={t.id === activeThread} nestedView="list" />
            </DraggableChat>
            <ChildRows parentId={t.id} activeThread={activeThread} view="list" />
          </Fragment>
        ))}
        {foot}
        {projects.map((g) => (
          <div key={groupKey(g)} onDrop={(e) => keepsOwnChats(e, g)}>
            {renderProject(g, inProject)}
          </div>
        ))}
      </Collapse>
    </div>
  );
}

/** A project's own chats let go on its heading, or anywhere in it that is no chat row, stay with it. */
function keepsOwnChats(e: DragEvent, project: ProjectGroupData) {
  const id = e.dataTransfer.getData(CHAT);
  if (!id || !draggedChats(id).every((chat) => project.threads.some((t) => t.id === chat))) return;
  e.preventDefault();
  e.stopPropagation();
}

function SectionHeader({
  section,
  collapsed,
  count,
  mark,
  previous,
  next,
}: {
  section: SidebarSection;
  collapsed: boolean;
  count: number;
  mark: ReactNode;
  previous?: string;
  next?: string;
}) {
  const renaming = useStore((s) => (s as AppState & SectionRename).renamingSection === section.id);
  const menu = useAnchor();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState<'before' | 'after' | null>(null);
  const toggle = () => setState((s) => ({ collapsedProjects: { ...s.collapsedProjects, [sectionKey(section.id)]: !collapsed } }));
  const side = (e: DragEvent) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return e.clientY > bounds.top + bounds.height / 2 ? 'after' : 'before';
  };
  if (renaming)
    return (
      <input
        className="rename-input side-section-input"
        autoFocus
        maxLength={80}
        aria-label="Section name"
        defaultValue={section.name}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          renameSectionNow(null);
          const name = e.currentTarget.value.trim();
          if (name) renameSection(section.id, name);
        }}
        onKeyDown={(e) => {
          if (isEnter(e)) e.currentTarget.blur();
          cancelOnEscape(e, () => renameSectionNow(null));
        }}
      />
    );
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <>
      <div
        className={`side-section-label ${menu.open ? 'menu-open' : ''} ${over ? `drop-${over}` : ''}`}
        role="button"
        aria-label={section.name}
        aria-expanded={!collapsed}
        tabIndex={0}
        draggable
        onClick={toggle}
        onKeyDown={onActivate(toggle)}
        onDoubleClick={() => renameSectionNow(section.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setAt({ x: e.clientX, y: e.clientY });
          menu.setOpen(true);
        }}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(SECTION, section.id);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(SECTION)) return;
          e.preventDefault();
          setOver(side(e));
        }}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => {
          const from = e.dataTransfer.getData(SECTION);
          if (!from) return;
          e.preventDefault();
          setOver(null);
          placeSection(from, section.id, side(e) === 'after');
        }}
      >
        <span className="side-section-name">
          <span className="side-section-title">{section.name}</span>
          {collapsed && <span className="side-section-count">{count}</span>}
          <Chevron size={12} strokeWidth={2} aria-hidden="true" />
          {mark}
        </span>
        <button
          ref={menu.ref}
          className="icon-btn xs"
          aria-label="Section actions"
          onClick={(e) => {
            e.stopPropagation();
            setAt(null);
            menu.toggle();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Ellipsis size={14} />
        </button>
      </div>
      <Menu anchor={at ?? menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-start" width={200}>
        <MenuItem icon={<Pencil size={15} />} onSelect={() => renameSectionNow(section.id)}>
          Rename
        </MenuItem>
        <MenuItem icon={<ArrowUp size={15} />} disabled={!previous} onSelect={() => placeSection(section.id, previous!, false)}>
          Move up
        </MenuItem>
        <MenuItem icon={<ArrowDown size={15} />} disabled={!next} onSelect={() => placeSection(section.id, next!, true)}>
          Move down
        </MenuItem>
        <MenuItem icon={<X size={15} />} onSelect={() => removeSection(section.id)}>
          Remove section
        </MenuItem>
      </Menu>
    </>
  );
}
