// What the drawer behind Chats lists: Pinned chats, Computers with Add a computer, and More (Usage, Scheduled, Bots, MoMo), then your avatar and Settings.
import type { MobileSnapshot } from '../contracts';
import type { ChatListItem } from '../components/ChatRow';
import { DrawerPanel, type DrawerComputer, type DrawerMore } from '../components/Drawer';
import { chatChips } from '../presentation/chatChips';
import { rowTitle } from '../presentation/homeRows';
import { initialsOf } from '../presentation/sessionState';
import { macWord } from '../macLink';
import { useListedMachines } from '../remote/knownMachines';
import { attentionReason } from '../remote/machines';
import { stateWord } from './settingsWords';
import type { SettingsStart } from '../remote/useSettingsRoute';

/**
 * Every action closes the drawer first, as Claude's does, so the page it opens slides in over Chats. An action that is
 * absent is not offered: MoMo for an account without it, Scheduled while the computer is away, a chat while it cannot be opened.
 */
export function HomeDrawerPanel({
  user,
  state,
  chats,
  offline,
  leave,
  openChat,
  momo,
  bots,
  scheduled,
  settings,
  page,
  pair,
  usage,
}: {
  user: { name?: string; email?: string };
  state: MobileSnapshot;
  chats: ChatListItem[] | null;
  offline: boolean;
  /** Closes the drawer; every action calls it first. */
  leave: () => void;
  openChat?: (id: string) => void;
  momo?: () => void;
  /** the bots, while the computer offers them (designs/molly) */
  bots?: () => void;
  scheduled?: () => void;
  settings: () => void;
  /** Opens Settings on a computer's own page or on Usage. */
  page: (start: SettingsStart) => void;
  pair: () => void;
  /** The usage figure in percent while one holds; it is the Usage row's grey value. */
  usage?: number | null;
}) {
  const machines = useListedMachines();
  const then = (fn: () => void) => () => {
    leave();
    fn();
  };
  const now = Date.now();
  // sub-chats stay under their parent on the Chats page; the drawer lists the chats you started
  const pinned = (chats ?? [])
    .filter((chat) => !chat.parentId && chat.pinned)
    .map((chat) => ({
      id: chat.id,
      title: rowTitle(chat),
      waiting: chatChips(chat, now, offline).state === 'needsYou',
    }));
  const computers: DrawerComputer[] = [
    ...state.pairs.map((item) => ({
      id: `computer:${item.pairId}`,
      name: item.name?.trim() || 'Computer',
      word: macWord(state, item.pairId),
      open: then(() => page(`computer:${item.pairId}`)),
    })),
    ...(machines ?? [])
      .filter((item) => item.id !== 'local')
      .map((item) => ({
        id: `machine:${item.id}`,
        name: item.name,
        word: attentionReason(item) ?? stateWord(item.line),
        open: then(() => page(`machine:${item.id}`)),
      })),
  ];
  const more: DrawerMore[] = [
    { key: 'usage', title: 'Usage', value: usage == null ? undefined : `${usage}%`, onPress: then(() => page('usage')) },
  ];
  if (scheduled) more.push({ key: 'scheduled', title: 'Scheduled', onPress: then(scheduled) });
  if (bots) more.push({ key: 'bots', title: 'Bots', onPress: then(bots) });
  if (momo) more.push({ key: 'momo', title: 'MoMo', onPress: then(momo) });
  return (
    <DrawerPanel
      pinned={pinned}
      computers={computers}
      more={more}
      openChat={(id) => {
        leave();
        openChat?.(id);
      }}
      addComputer={then(pair)}
      initials={initialsOf(user)}
      settings={then(settings)}
    />
  );
}
