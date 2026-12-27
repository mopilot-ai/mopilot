// The most urgent state among a project's chats, read while its heading is collapsed so the heading can say what it hides.
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/core';
import { useLimitClock } from '../../lib/limitClock';
import { limitedWords } from '../../../shared/snooze.mjs';
import type { Thread } from '../../store/types';
import { chatOf } from '../../store/chats';
import { chatAgentTabs } from '../../lib/agentTabs';
import { useSidebarLineage } from '../../session/harness/claude/desktopLineage';
import { chatRowState, rowRuntime } from '../../session/chatRowState';
import { mostUrgent, type Urgency } from '../../session/urgency';
import { ensureSession, useSessions } from '../../store/session/useSession';
import { EMPTY_SESSION } from '../../store/session/sessionState';
import { adapterTasksOf, useAdapterTasksRevision } from '../../store/backgroundTasks';

const NONE: Thread[] = [];

/** The most urgent state of `threads`; nothing is read (null) while `on` is false, so an open project costs nothing. */
export function useGroupUrgency(threads: readonly Thread[], on: boolean): Urgency | null {
  const v = useSidebarLineage();
  const members = on ? threads : NONE;
  const ids = members.map((t) => t.id);
  const key = ids.join('\n');
  useAdapterTasksRevision();
  const runtimes = useStore(useShallow((s) => ids.map((id) => rowRuntime(s.runtime[id]))));
  const requests = useStore(useShallow((s) => (ids.length ? s.pending.filter((p) => ids.includes(p.threadId as string)) : [])));
  const elsewheres = useStore(useShallow((s) => ids.map((id) => s.elsewhere[id])));
  const unreads = useStore(useShallow((s) => ids.map((id) => !!s.unread[id])));
  const limits = useStore(useShallow((s) => ids.map((id) => s.chatLimited?.[id])));
  useLimitClock(limits.some(Boolean));
  const handoffs = useStore(useShallow((s) => ids.map((id) => !!chatAgentTabs(s.agentTabs, id, chatOf)?.tabs.some((t) => t.signin))));
  // a collapsed heading mounts no rows, so it asks main for the chats' status snapshots itself
  useEffect(() => {
    if (key) for (const id of key.split('\n')) ensureSession(id);
  }, [key]);
  return useSessions(
    useShallow((all) =>
      mostUrgent(
        members.map((thread, at) =>
          chatRowState({
            thread,
            session: all.sessions[thread.id] ?? EMPTY_SESSION,
            runtime: runtimes[at],
            requests,
            adapterTasks: adapterTasksOf(thread.id),
            elsewhere: elsewheres[at],
            unread: unreads[at],
            limited: !!limitedWords(limits[at], Date.now()),
            linked: v.children[thread.id],
            asks: !!v.wrapUps?.[thread.id]?.ask || handoffs[at],
          }),
        ),
      ),
    ),
  );
}
