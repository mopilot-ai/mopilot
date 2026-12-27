// Small pieces the Bots page shares: the status chip, an item's latest event, words shown as Markdown, when something happened, where a bot's chat opens, and a titled card.
import type { ReactNode } from 'react';
import { Markdown } from '../markdown/Markdown';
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

export const Status = ({ status }: { status: string }) => (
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

/** The letter in a bot's mark: the first whole character of its name, an emoji included. */
export const initialOf = (bot: Pick<MollyBot, 'name'>) => ([...bot.name][0] ?? '').toUpperCase();

/** Who wrote a comment, as the page names them. */
export const authorOf = (bot: Pick<MollyBot, 'name'>, actor: string) =>
  actor === 'owner' ? 'You' : actor === 'outside' ? 'Someone outside' : bot.name;

/** What a link points to; a chat and an automation are known by an id nobody reads. */
const LINKED: Record<string, (ref: string) => string> = {
  session: () => 'a worker chat',
  automation: () => 'a reminder or schedule',
  pr: (ref) => `a pull request: ${ref}`,
  file: (ref) => `a file: ${ref}`,
};

/** What one event says, in plain words. */
export function eventText(e: MollyEvent): string {
  if (e.kind === 'comment') return e.data.text ?? 'A comment';
  if (e.kind === 'status')
    return `${LABEL[e.data.from ?? ''] ?? e.data.from} → ${LABEL[e.data.to ?? ''] ?? e.data.to}${e.data.note ? `: ${e.data.note}` : ''}`;
  if (e.kind === 'ask')
    return e.data.ask && typeof e.data.ask === 'object' && 'text' in e.data.ask
      ? String((e.data.ask as { text: unknown }).text)
      : 'A question';
  if (e.kind === 'link') return `Linked ${LINKED[e.data.kind ?? '']?.(e.data.ref ?? '') ?? e.data.ref}`;
  if (e.kind === 'create') return `Opened as ${LABEL[e.data.status ?? ''] ?? e.data.status}`;
  if (e.kind === 'snooze') return 'Snoozed';
  return 'Updated';
}

/** Words on an item or in a room, as Markdown: the bots are told that it renders. */
export const Words = ({ text, cwd }: { text: string; cwd?: string }) => (
  <div className={s.words}>
    <Markdown text={text} cwd={cwd} />
  </div>
);

/** Where one of a bot's chats opens: the Home Chat in the Chat tab, any other in the Chats tab. */
export const chatRoute = (bot: Pick<MollyBot, 'id'>, chat: Pick<MollyChat, 'chatId' | 'role'>): Route =>
  chat.role === 'home' ? { name: 'bots', botId: bot.id, tab: 'chat' } : { name: 'bots', botId: bot.id, tab: 'chats', chatId: chat.chatId };

/** Waits that could not be delivered after their tries: they wait for the owner under Needs you, with the cause and Try again. */
export const undeliveredWaits = (bot: Pick<MollyBot, 'waits'>) => (bot.waits ?? []).filter((w) => w.spec?.undelivered);

/** What the Items tab holds for the owner: items that need them, and waits that could not be delivered. */
export const itemsNeedYou = (bot: Pick<MollyBot, 'waits' | 'counts'>) => bot.counts.needs_you + undeliveredWaits(bot).length;

/** The bot's chats that wait on an approval or an answer: no other list of chats shows them. */
export const waitingChats = (bot: Pick<MollyBot, 'chats'>) => bot.chats.filter((c) => c.needs);

/** Everything of a bot that waits for its owner. */
export const needsYou = (bot: Pick<MollyBot, 'waits' | 'counts' | 'chats'>) => itemsNeedYou(bot) + waitingChats(bot).length;

/** Whether a bot has live work: an item in progress, a background run, or a chat that stopped to ask its owner. */
export const atWork = (bot: Pick<MollyBot, 'counts' | 'chats' | 'runs'>) =>
  bot.counts.working > 0 || waitingChats(bot).length > 0 || bot.runs.some((run) => run.status === 'running');

/** What a waiting chat wants, after its name. */
export const NEED_WORDS = { approval: 'needs your approval', question: 'has a question for you' } as const;

/** The row of Upcoming an automation link points to: set when its link is clicked, taken by the Activity tab once it shows. */
export const focusWait = { id: null as string | null };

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
