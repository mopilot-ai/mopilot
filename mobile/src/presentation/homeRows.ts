// What the Chats home says per row and per section (design-v2 6.1): the one fact under a title, the mark column, the windows and folds of Needs input, a project and the late projects, and the computer filter.
import { ageLabel } from './chatRowParts';
import { chatChips, harnessChip } from './chatChips';
import { t } from '../ui/i18n';

/** The chat fields these rules read; ask, last, queued and limit are sent by newer computers only. */
export type RowChat = {
  id: string;
  title?: string;
  state?: string;
  unread?: boolean;
  harness?: string;
  at?: number;
  ended?: string;
  hostId?: string;
  /** A card the chat's Host waits on. */
  hostCard?: boolean;
  /** When the running turn began (epoch ms); `at` is only when the computer last heard from the chat. */
  since?: number;
  /** What the chat asks, in the computer's words ("Run git status --short?"). */
  ask?: string;
  /** The last line the agent said. */
  last?: string;
  /** A chat started offline that waits for its computer. */
  queued?: boolean;
  /** "Limit reached · resets 4:30 PM" when the agent's plan has run out. */
  limit?: string;
};

export type Fact = { words: string; bad: boolean; wrap: boolean };
export type Mark = 'ask' | 'unread' | null;

/** Needs input shows this many rows before "Show N more". */
export const NEEDS_FIRST = 5;
/** A project that is not among this many by activity may fold into "Other projects". */
export const OTHER_AFTER = 6;
/** A chat idle this long is folded into its section's "Quiet (N)" row. */
export const QUIET_DAYS = 3;
const DAY = 86_400_000;

const waiting = (chat: RowChat) => chat.state === 'waiting';
/** "2 min", then the age as the row's time says it ("1h"). */
const spent = (from: number, now: number) => {
  const minutes = Math.floor((now - from) / 60_000);
  return minutes < 60 ? t('homeList.minutes', { n: minutes }) : (ageLabel(from, now) as string);
};

/** The mark at the end of a title line: the accent dot while the chat asks, a small ink dot once it finished unseen; none while no state is claimed. */
export function rowMark(chat: RowChat, o: { offline: boolean; childWaits?: boolean }): Mark {
  if (o.offline) return null;
  if (waiting(chat) || o.childWaits) return 'ask';
  if (chat.state !== 'running' && chat.ended !== 'failed' && chat.ended !== 'lost' && chat.unread === true) return 'unread';
  return null;
}

/**
 * The one grey line under a title. Order: ask, Working, stopped, limit, will start on reconnect, the host's line, the last agent line.
 * A computer that is away claims no state: only the queued start and the last line are said. `project` is put first (By state only).
 */
export function rowFact(
  chat: RowChat,
  o: { now: number; offline: boolean; project?: string; childWaits?: boolean; host?: string | null },
): Fact | null {
  const made = (words: string, bad = false, wrap = true): Fact => ({ words: o.project ? `${o.project} · ${words}` : words, bad, wrap });
  if (!o.offline) {
    if (o.host && (chat.hostCard || o.childWaits)) return made(o.host);
    if (waiting(chat)) return made(chat.ask || t('homeList.waitingForYou'));
    if (o.childWaits) return made(t('homeList.subChatNeedsYou'));
    if (chat.state === 'running') {
      // a chat that has gone silent says since when, not how long it has been at work
      const quiet = chatChips(chat, o.now).state === 'quiet' && typeof chat.at === 'number';
      if (quiet) return made(t('homeList.workingUpdated', { time: spent(chat.at as number, o.now) }), false, false);
      const began = typeof chat.since === 'number' && o.now - chat.since >= 60_000 ? chat.since : null;
      return made(began === null ? t('homeList.working') : t('homeList.workingFor', { time: spent(began, o.now) }), false, false);
    }
    if (chat.ended === 'failed' || chat.ended === 'lost')
      return made(t('homeList.stopped', { agent: harnessChip(chat.harness) ?? t('homeList.agent') }), true);
    if (chat.limit) return made(chat.limit);
  }
  if (chat.queued) return made(t('homeList.willStart'));
  if (o.host) return made(o.host);
  if (chat.last) return made(chat.last, false, false);
  // By state with nothing to say still names the project
  return o.project ? { words: o.project, bad: false, wrap: false } : null;
}

/** The name a chat goes by wherever it is named: its title, else "New chat". */
export const rowTitle = (chat: { title?: string }): string => chat.title?.trim() || t('homeList.newChat');

/** The chats of one computer (`local` is the Mac the phone is paired with); every chat when `computer` is null. */
export const onComputer = <T extends RowChat>(chats: T[], computer: string | null): T[] =>
  computer ? chats.filter((chat) => (chat.hostId ?? 'local') === computer) : chats;

/** A chat that is neither waiting, running, unread nor failed and has been still for days: the section folds it. */
export function isQuiet(chat: RowChat, now: number): boolean {
  if (waiting(chat) || chat.state === 'running' || chat.unread === true || chat.ended === 'failed' || chat.ended === 'lost') return false;
  return typeof chat.at === 'number' && now - chat.at > QUIET_DAYS * DAY;
}

/** A section's chats without its quiet ones, and those folded; nothing folds when every chat is quiet (a header over one fold row says nothing) or a family hangs under it. */
export function splitQuiet<T extends RowChat>(chats: T[], hasFamily: (chat: T) => boolean, now: number): { live: T[]; quiet: T[] } {
  const quiet = chats.filter((chat) => isQuiet(chat, now) && !hasFamily(chat));
  if (!quiet.length || quiet.length === chats.length) return { live: chats, quiet: [] };
  return { live: chats.filter((chat) => !quiet.includes(chat)), quiet };
}

/** After the sixth project by activity, a project with one idle chat folds into "Other projects (N)". */
export function foldOtherProjects<S extends { chats: RowChat[] }>(sections: S[], now: number): { shown: S[]; other: S[] } {
  const shown: S[] = [];
  const other: S[] = [];
  sections.forEach((section, i) => {
    const [only] = section.chats;
    const foldable = i >= OTHER_AFTER && section.chats.length === 1 && !waiting(only) && only.state !== 'running' && only.unread !== true;
    (foldable ? other : shown).push(section);
  });
  // one folded project is shown instead of a row that names it
  return other.length === 1 ? { shown: [...shown, ...other], other: [] } : { shown, other };
}
