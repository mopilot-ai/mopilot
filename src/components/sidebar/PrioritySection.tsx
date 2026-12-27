// The activity view's Priority list and its count on the sidebar menu: the chats that need the person first (main's attention feed), then this window's unread and waiting chats.
import { memo, useMemo, useRef } from 'react';
import type { AttentionItem, AttentionKind } from '../../../shared/attention.mjs';
import { heartbeatMessage } from '../../../shared/heartbeatMessage.mjs';
import { clearAttention, useAttention } from '../../lib/attention';
import { isOwnChat } from '../../lib/botChats';
import { useChatMachine } from '../../lib/chatMachine';
import { useChatStarts } from '../../lib/chatStarts';
import { stripDirectives } from '../../lib/codexDirectives';
import { stripInjectedContext } from '../../lib/format';
import { openNeededChat } from '../../session/openNeededChat';
import { SidebarChatShortcut } from '../../session/sidebarShortcuts';
import { useStore, threadTitle, set as setState } from '../../store/core';
import { projectForThread } from '../../store/projects';
import { focusedChat } from '../../store/split';
import type { ThreadItem } from '../../store/types';
import { HostMark } from '../ui/HostMark';
import { Check } from '../ui/icons';
import { Tooltip } from '../ui/Popover';
import { StartingChatRows } from './StartingChatRows';

/** What each entry says: the card's word, shown before the notice's own text. */
const WORDS: Record<AttentionKind, string> = {
  approval: 'Needs your approval',
  question: 'Has a question',
  handoff: 'Your turn',
  failed: 'Failed',
  finished: '',
};

export function PrioritySection() {
  const starting = useChatStarts();
  const needed = useAttention();
  const threads = useStore((s) => s.threads);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pending);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const listed = new Set(needed.map((i) => i.chatId));
  const others = [...new Set([...pending.map((p) => p.threadId).filter(Boolean), ...Object.keys(unread).filter((k) => unread[k])])].filter(
    (id): id is string => !!id && !listed.has(id) && !!threads[id] && !isOwnChat(momoChats, botChats, id),
  );
  const readAll = () => {
    setState({ unread: {} });
    clearAttention();
  };
  return (
    <div className="sidebar-section">
      <div className="side-label-row">
        <span className="side-label">Priority</span>
        <div className="side-label-actions">
          <Tooltip label="Mark all as read">
            <button className="icon-btn sm" onClick={readAll} aria-label="Mark all as read">
              <Check size={14} />
            </button>
          </Tooltip>
        </div>
      </div>
      <StartingChatRows entries={starting} />
      {needed.length === 0 && others.length === 0 && starting.length === 0 && (
        <div className="side-row empty-note recents">Nothing needs attention</div>
      )}
      {needed.map((item) => (
        <PriorityCard key={item.chatId} id={item.chatId} item={item} />
      ))}
      {others.map((id) => (
        <PriorityCard key={id} id={id} />
      ))}
    </div>
  );
}

/** How much of a reply the Priority snippet reads: it shows 160 characters, so a longer reply's deltas change nothing here. */
export const SNIPPET_SOURCE_CHARS = 4000;

/** The start of a chat's latest agent reply, or '' when it has none: a string, so a delta in another chat or past the start changes nothing here. */
export function lastAgentText(turns: readonly { items: readonly ThreadItem[]; status?: string }[] | undefined): string {
  for (let t = (turns?.length ?? 0) - 1; t >= 0; t--) {
    const items = turns![t].items;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.type === 'agentMessage' && item.text)
        return heartbeatMessage(item.text, turns![t].status === 'inProgress').slice(0, SNIPPET_SOURCE_CHARS);
    }
  }
  return '';
}

/**
 * One chat in Priority. It reads only its own chat, so another chat's stream re-renders no other card. `item`: its entry
 * in the attention feed, which alone describes a chat only a machine's Host lists.
 */
const PriorityCard = memo(function PriorityCard({ id, item }: { id: string; item?: AttentionItem }) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const t = useStore((s) => s.threads[id]);
  const title = useStore((s) => (s.threads[id] ? threadTitle(s.threads[id], s.chatInitialTitles) : ''));
  const projects = useStore((s) => s.savedProjects);
  const selected = useStore((s) => focusedChat(s) === id);
  const asked = useStore((s) => s.pending.some((p) => p.threadId === id));
  const { machine } = useChatMachine(id);
  const last = useStore((s) => lastAgentText(s.runtime[id]?.turns));
  const reply = useMemo(
    () => (last ? stripDirectives(last, true) : stripInjectedContext(t?.preview ?? '')).replace(/[`*#]/g, '').slice(0, 160),
    [last, t?.preview],
  );
  const kind = item?.kind ?? (asked ? 'approval' : 'finished');
  const word = WORDS[kind];
  // a waiting card is its word alone, a step handed to the person adds which; an ended turn adds what it said
  const said = item?.detail ?? '';
  const ended = reply || said || (item ? 'Finished' : '');
  const detail = kind === 'failed' || kind === 'handoff' ? said : kind === 'finished' ? ended : '';
  return (
    <button
      ref={rowRef}
      data-sidebar-chat={id}
      data-attention={item?.kind}
      className={`priority-card ${selected ? 'selected' : ''}`}
      onClick={() => openNeededChat(id, item)}
    >
      <span className="priority-heading">
        <span className="priority-title">
          {title || item?.title || 'Untitled chat'}{' '}
          <span className="priority-project">{t ? (projectForThread(t, projects)?.name ?? '') : (item?.machine ?? '')}</span>
        </span>
        {machine && <HostMark id={machine.id} name={machine.name} cloud={machine.row?.cloud} />}
      </span>
      <span className="priority-snippet">
        {word && <span className={`priority-word ${kind}`}>{word}</span>}
        {word && detail ? ' · ' : ''}
        {detail}
      </span>
      <SidebarChatShortcut row={rowRef} />
    </button>
  );
});

/** The Activity view menu item's mark: how many chats need the person (the Dock icon's count), else a dot for anything else unread. */
export function ActivityMark() {
  const count = useAttention().length;
  // MoMo's chats have their own dot on MoMo's row
  const pending = useStore((s) => s.pending.some((p) => !isOwnChat(s.momoChats, s.botChats, p.threadId)));
  const unread = useStore((s) => Object.keys(s.unread).some((id) => s.unread[id] && !isOwnChat(s.momoChats, s.botChats, id)));
  if (!count) return pending || unread ? <span className="activity-dot" /> : null;
  const label = count === 1 ? '1 chat needs you' : `${count} chats need you`;
  return (
    <span className="activity-count" role="img" aria-label={label}>
      {count > 99 ? '99+' : count}
    </span>
  );
}
