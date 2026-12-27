// The sidebar's "By machine" view: one group per place chats run (this Mac, each machine), each showing its newest chats and a Show more; a machine's heading carries its status dot, its menu and a new chat on it.
import { Fragment, useMemo, useSyncExternalStore } from 'react';
import { Collapse } from '../ui/Presence';
import { Menu, MenuItem, Tooltip, useAnchor } from '../ui/Popover';
import { ChevronRight, Ellipsis, Settings2, SquarePen } from '../ui/icons';
import { HostMark } from '../ui/HostMark';
import { ConnectionColorMenu } from './ConnectionColorMenu';
import { MachineMuteItem } from './MuteMenuItem';
import { machineRoute } from '../../lib/connectionsRoute';
import { useStore, set as setState, get as getState, toast } from '../../store/core';
import { visibleChats } from '../../store/split';
import { deletionVisibility } from '../../store/deletionVisibility';
import { navigate } from '../../store/panes';
import { pickNewChatHost } from '../../store/projects';
import { onActivate } from '../../lib/focus';
import { useHostChats } from '../../lib/hostChats';
import { useHostMachines } from '../../lib/hostMachines';
import { useHostChatIndex } from '../../lib/hostChatIndex';
import { useNativeIndex, useNativeShown } from '../../lib/hostNativeSessions';
import { panelShown } from '../../lib/shellFit';
import { ignoring } from '../../lib/ignored';
import { native } from '../../lib/native';
import { familiesOf } from '../../lib/sidebarFamilyIndex';
import { isOwnChat } from '../../lib/botChats';
import { useAbsentChats, useHiddenMachines } from '../../session/listedChats';
import { machineEntry } from '../../lib/machineFilter';
import { useSidebarLineage } from '../../session/harness/claude/desktopLineage';
import { type MachineGroupData, TRUNCATED_NOTE, machineGroups } from './machineGroupData';
import { DraggableChat, ThreadRow } from './ThreadRow';
import { ChildRows } from './ChildRows';
import { MachineChatRow } from './MachineChatRow';
import { NativeSessionRow } from './NativeSessionRow';
import { useRequiredChats } from './useRequiredChats';
import { sectionOfChat } from '../../lib/chatSections';
import { EMPTY_MAP, EMPTY_SECTIONS } from './SidebarSections';
import { WindowFoot } from './WindowFoot';
import { chatWindow } from './chatWindow';
import type { HarnessKind } from '../../harness/adapter';
import { harnessInfo } from '../../harness/registry';

/** Chats a group shows before its Show more. */
export const VISIBLE_PER_MACHINE = 5;
const EMPTY: Record<string, number> = {};
/** An agent family a Host names ('claude', 'acp:opencode') as the registry calls it. */
const nativeFamilyLabel = (family: string) => harnessInfo(family as HarnessKind)?.label;

/** The groups the view draws, from the chat records, the machines and the Mac's index of what each machine lists. */
export function useMachineGroups(): MachineGroupData[] {
  const v = useSidebarLineage();
  const threads = useStore((s) => s.threads);
  const listed = useStore((s) => s.threadOrder);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const claudeArchived = useStore((s) => s.claudeArchived ?? EMPTY);
  const archived = useStore((s) => s.archived);
  const { machines } = useHostMachines();
  const { owners, status } = useHostChats();
  // a chat deleted here is gone for good: the machine may list it for a while yet (it is told when it is next reached)
  const deletions = useSyncExternalStore(deletionVisibility.subscribe, deletionVisibility.snapshot);
  const { indexes, answered } = useHostChatIndex(() => visibleChats(getState()));
  const nativeIndexes = useNativeIndex();
  const hiddenMachines = useHiddenMachines();
  // a snoozed chat is in the Snoozed row, not its machine's group
  const absent = useAbsentChats(v);
  const allRoots = familiesOf(v, listed, threads, momoChats, botChats, 'activity', undefined, absent).roots;
  // a chat filed in a section is listed there, not under its machine (lib/chatSections.ts)
  const sections = useStore((s) => s.prefs.sidebarSections ?? EMPTY_SECTIONS);
  const chatSection = useStore((s) => s.chatSection ?? EMPTY_MAP);
  const roots = useMemo(() => allRoots.filter((id) => !sectionOfChat(sections, chatSection, id)), [allRoots, sections, chatSection]);
  return useMemo(() => {
    const gone = new Set(archived.map((t) => t.id));
    // MoMo's chats are in no list of chats (a Host does not list them; this is the rule on this side too)
    const hidden = (id: string) =>
      !!claudeArchived[id] || gone.has(id) || isOwnChat(momoChats, botChats, id) || (deletions >= 0 && deletionVisibility.has(id));
    // the machines that had a chat moved into a section: one left with no rows says so
    const filedOn = new Set(
      allRoots.filter((id) => sectionOfChat(sections, chatSection, id) && !hidden(id)).map((id) => owners.get(id) ?? ''),
    );
    const groups = machineGroups({
      roots,
      threads,
      ownerOf: (id) => owners.get(id) ?? '',
      hidden,
      // a failed read after an answer keeps the owners it had: only before the first answer is nothing known
      ownersKnown: status !== 'unknown',
      machines,
      indexed: indexes,
      answered,
      macName: 'This Mac',
      native: nativeIndexes,
      harnessLabel: nativeFamilyLabel,
    });
    // a machine the person hid in the sidebar's filter has no group
    // a hidden group stays only for its chats on screen, the only ones of it left in the roots
    return groups.flatMap((group) => {
      const g = group.empty && filedOn.has(group.id) ? { ...group, allFiled: true } : group;
      if (!hiddenMachines.includes(machineEntry(g.id))) return [g];
      const rows = g.rows.filter((r) => r.kind === 'thread');
      return rows.length ? [{ ...g, rows, note: null, loading: false, truncated: false, nativeNotes: [], nativeFailed: false }] : [];
    });
  }, [
    allRoots,
    roots,
    sections,
    chatSection,
    threads,
    momoChats,
    botChats,
    owners,
    status,
    claudeArchived,
    archived,
    deletions,
    machines,
    indexes,
    answered,
    nativeIndexes,
    hiddenMachines,
  ]);
}

/** The groups, one under the other. */
export function MachineGroups({ activeThread }: { activeThread: string | null }) {
  const groups = useMachineGroups();
  // main asks a machine's Host for the sessions started outside MoPilot only while its group is expanded here and the sidebar shows
  const collapsed = useStore((s) => s.collapsedProjects);
  const sidebarShown = useStore((s) => !s.shellFit || panelShown(s, 'sidebar'));
  useNativeShown(
    groups.filter((g) => g.id && !collapsed[g.key]).map((g) => g.id),
    sidebarShown,
  );
  return (
    <>
      {groups.map((g) => (
        <MachineGroup key={g.key} group={g} activeThread={activeThread} />
      ))}
    </>
  );
}

function MachineGroup({ group, activeThread }: { group: MachineGroupData; activeThread: string | null }) {
  const menu = useAnchor();
  const collapsed = useStore((s) => !!s.collapsedProjects[group.key]);
  const expanded = !collapsed;
  const roots = useMemo(() => group.rows.flatMap((r) => (r.kind === 'thread' ? [r.thread] : [])), [group.rows]);
  const required = useRequiredChats(roots, activeThread);
  // Show more survives the group being folded and the view being switched: it is the store's, as a project's is
  const revealed = useStore((s) => s.revealedChats[group.key] ?? 0);
  const { visible, foot, more } = chatWindow(group.rows, VISIBLE_PER_MACHINE, revealed, (r) => r.kind === 'thread' && required.has(r.key));
  const reveal = (n: number) => setState((s) => ({ revealedChats: { ...s.revealedChats, [group.key]: n } }));
  const toggle = () => setState((s) => ({ collapsedProjects: { ...s.collapsedProjects, [group.key]: !collapsed } }));
  const offline = group.dot === 'off';
  const manage = () => navigate(machineRoute(group.id));
  const newChat = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (offline)
      return void toast(`${group.name} is offline. Reconnect it to start a chat there.`, 'info', {
        action: { label: 'Manage connection', run: manage },
      });
    pickNewChatHost({ id: group.id || 'local', name: group.name });
    navigate({ name: 'home' });
  };
  return (
    <div className="project-group machine-group" data-machine-group={group.id || 'this-mac'}>
      <div
        className={`side-row project-row ${menu.open ? 'menu-open' : ''}`}
        role="button"
        aria-label={group.name}
        aria-expanded={expanded}
        tabIndex={0}
        onClick={toggle}
        onKeyDown={onActivate(toggle)}
      >
        <span className="side-row-name project-row-name">
          <span className="side-row-label">
            <bdi>{group.name}</bdi>
          </span>
          {group.id && <HostMark id={group.id} name={group.name} cloud={group.cloud} size={16} />}
          {group.dot && (
            <span
              className={`by-machine-dot ${group.dot}`}
              role="img"
              aria-label={group.dot === 'on' ? 'Connected' : 'Not connected'}
              title={group.dot === 'on' ? 'Connected' : 'Not connected'}
            />
          )}
          <ChevronRight className="project-disclosure" size={14} aria-hidden="true" />
        </span>
        <span className="row-actions">
          {group.id && (
            <Tooltip label="Machine actions">
              <button
                ref={menu.ref}
                className="icon-btn xs"
                aria-label={`Actions for ${group.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  menu.toggle();
                }}
              >
                <Ellipsis size={15} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={offline ? `${group.name} is not connected` : `New chat on ${group.name}`}>
            <button className="icon-btn xs" aria-label={`New chat on ${group.name}`} aria-disabled={offline || undefined} onClick={newChat}>
              <SquarePen size={14} />
            </button>
          </Tooltip>
        </span>
      </div>
      <Collapse open={expanded} className="side-collapse">
        {group.note && (
          <div className={`side-row empty-note machine-note ${group.loading ? 'loading' : ''}`}>
            {group.note}
            {offline && !group.loading && (
              <button type="button" className="link-btn" onClick={manage}>
                Manage
              </button>
            )}
          </div>
        )}
        {group.empty && <div className="side-row empty-note">{group.allFiled ? 'All chats are in sections' : 'No chats'}</div>}
        {group.nativeFailed && (
          <div className="side-row empty-note machine-note native-failed">
            Couldn't read sessions on {group.name}.{' '}
            <button
              type="button"
              className="link-btn"
              onClick={() => void native.hostNative.retry(group.id).catch(ignoring('read the sessions on a machine again'))}
            >
              Try again
            </button>
          </div>
        )}
        {visible.map((row) =>
          row.kind === 'thread' ? (
            <Fragment key={row.key}>
              {/* draggable into a section; machine rows keep their own order, so a row takes no drop */}
              <DraggableChat id={row.key} orderKey="" ids={[]}>
                <ThreadRow thread={row.thread} active={row.key === activeThread} nestedView="list" projectHostId={group.id || undefined} />
              </DraggableChat>
              <ChildRows
                parentId={row.key}
                activeThread={activeThread}
                view="list"
                projectHostId={group.id || undefined}
                order="activity"
              />
            </Fragment>
          ) : row.kind === 'native' ? (
            <NativeSessionRow key={row.key} machineId={row.machineId} machineName={group.name} row={row.row} offline={offline} />
          ) : (
            <MachineChatRow
              key={row.key}
              machineId={row.machineId}
              machineName={group.name}
              row={row.row}
              live={row.live}
              offline={group.dot === 'off'}
            />
          ),
        )}
        <WindowFoot foot={foot} label={group.name} onMore={() => reveal(more)} onLess={() => reveal(0)} />
        {group.truncated && <div className="side-row empty-note machine-note">{TRUNCATED_NOTE}</div>}
        {group.nativeNotes.map((words) => (
          <div key={words} className="side-row empty-note machine-note native-note">
            {words}
          </div>
        ))}
      </Collapse>
      {group.id && (
        <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-start" width={200}>
          <MenuItem icon={<Settings2 size={15} />} onSelect={manage}>
            Manage connection
          </MenuItem>
          <ConnectionColorMenu machineId={group.id} />
          <MachineMuteItem machineId={group.id} name={group.name} icon />
        </Menu>
      )}
    </div>
  );
}
