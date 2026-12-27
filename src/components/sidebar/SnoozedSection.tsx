// The sidebar's Snoozed row, last in the lists and collapsed: the chats snoozed until a time, soonest first, each with the sessions it started. Opening a snoozed one brings it back.
import { useState } from 'react';
import { Collapse } from '../ui/Presence';
import { ChevronDown } from '../ui/icons';
import { useStore, threadTitle } from '../../store/core';
import { byActivity } from '../../lib/chatActivity';
import { snoozedAway } from '../../session/listedChats';
import { sidebarFamilies } from '../../lib/sidebarFamilies';
import { useFamilyLineage } from '../../session/harness/claude/desktopLineage';
import { isSnoozed, snoozeOf } from '../../../shared/snooze.mjs';
import { bringBack } from '../../session/snoozeActions';
import { ThreadRow } from './ThreadRow';

/** The Snoozed row's chats: the snoozed one waking soonest first, the sessions a chat started under it. */
function useSnoozedRows() {
  const view = useFamilyLineage();
  const snoozes = useStore((s) => s.chatSnooze);
  const threads = useStore((s) => s.threads);
  const away = useStore((s) => snoozedAway(view, s.chatSnooze, s.threads, s.momoChats, s.botChats));
  const until = (id: string) => snoozeOf(snoozes?.[id])?.until ?? Number.MAX_SAFE_INTEGER;
  const ids = [...away].sort((a, b) => until(a) - until(b) || byActivity(threads[a], threads[b]));
  const { roots, descendants } = sidebarFamilies(view, ids);
  return roots.flatMap((root) => [
    { thread: threads[root], parent: null },
    ...descendants.get(root)!.map((id) => ({ thread: threads[id], parent: threads[view.children[id].parentId] })),
  ]);
}

export function SnoozedSection({ activeThread }: { activeThread: string | null }) {
  const list = useSnoozedRows();
  const snoozes = useStore((s) => s.chatSnooze);
  const initialTitles = useStore((s) => s.chatInitialTitles);
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <div className="sidebar-section" data-snoozed-section>
      <div className="side-label-row">
        <button className="side-label with-chevron" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          Snoozed
          <span className="snoozed-count">{list.length}</span>
          <ChevronDown size={12} strokeWidth={2} className={open ? '' : 'rot-90'} />
        </button>
      </div>
      <Collapse open={open} className="side-collapse">
        {list.map(({ thread, parent }) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            active={thread.id === activeThread}
            depth={parent ? 1 : 0}
            startedBy={parent ? threadTitle(parent, initialTitles) : undefined}
            // opening a snoozed chat ends its snooze: the person came for it
            onOpen={isSnoozed(snoozes?.[thread.id]) ? (id) => void bringBack(id) : undefined}
          />
        ))}
      </Collapse>
    </div>
  );
}
