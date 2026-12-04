// Small pieces the Bots page shares: the status chip, an item's latest event, when something happened, where a bot's chat opens, and a titled card.
import type { ReactNode } from 'react';
import type { MollyBot, MollyChat, MollyEvent, MollyItem } from '../../../shared/model/molly';
import type { Route } from '../../../shared/model/window';
import s from './bots.module.css';

const LABEL: Record<string, string> = {
  planned: 'Planned',
  working: 'Working',
  waiting: 'Waiting',
  needs_you: 'Needs you',
  done: 'Done',
  canceled: 'Canceled',
};

export const Status = ({ status }: { status: MollyItem['status'] }) => (
  <span className={s.status} data-status={status}>
    {LABEL[status] ?? status}
  </span>
);

/** The last comment or status change on an item, in one line. */
export function lastEvent(item: MollyItem): MollyEvent | null {
  for (let i = item.events.length - 1; i >= 0; i--) {
    const e = item.events[i];
    if (e.kind === 'comment' || e.kind === 'status' || e.kind === 'ask') return e;
  }
  return null;
}

/** What one event says, in plain words. */
export function eventText(e: MollyEvent): string {
  if (e.kind === 'comment') return e.data.text ?? 'A comment';
  if (e.kind === 'status')
    return `${LABEL[e.data.from ?? ''] ?? e.data.from} → ${LABEL[e.data.to ?? ''] ?? e.data.to}${e.data.note ? `: ${e.data.note}` : ''}`;
  if (e.kind === 'ask')
    return e.data.ask && typeof e.data.ask === 'object' && 'text' in e.data.ask
      ? String((e.data.ask as { text: unknown }).text)
      : 'A question';
  if (e.kind === 'link') return `Linked ${e.data.kind}: ${e.data.ref}`;
  if (e.kind === 'create') return `Opened as ${LABEL[e.data.status ?? ''] ?? e.data.status}`;
  if (e.kind === 'snooze') return 'Snoozed';
  return 'Updated';
}

/** Where one of a bot's chats opens: the Home Chat in the Chat tab, any other in the Chats tab. */
export const chatRoute = (bot: Pick<MollyBot, 'id'>, chat: Pick<MollyChat, 'chatId' | 'role'>): Route =>
  chat.role === 'home' ? { name: 'bots', botId: bot.id, tab: 'chat' } : { name: 'bots', botId: bot.id, tab: 'chats', chatId: chat.chatId };

export const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Card({ title, children, meta }: { title?: ReactNode; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.card}>
      {title ? <h3 className={s.cardTitle}>{title}</h3> : null}
      {meta ? <div className={s.meta}>{meta}</div> : null}
      {children}
    </section>
  );
}
