// The Chats home's list (design-v2 6.1): Needs input first, then one section per project (or Working and Done) as flat rows with hairlines, each chat's sub-chats under it, folds for the quiet chats, the late projects and the windows, the search field when it is open, the loading skeleton; the view menu and the computer filter are handed to the page's header.
import { Fragment, useDeferredValue, useMemo, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { ChatRow, type ChatListItem } from '../components/ChatRow';
import { ChatRowMenu, type RowMenuOwner } from '../components/ChatRowMenu';
import { useHomeOverlay, useHomeView } from '../components/HomeOverlay';
import { useSearchableList } from '../components/ChatSearch';
import type { ListStatusStore } from '../listStatus';
import { useFoundChats, withFound, type Ask } from '../useFoundChats';
import { LoadMoreChats } from '../components/LoadMoreChats';
import { FamilyFold, FamilyLine, FoldRow, HOME_EDGE, Separator, SectionTitle, SkeletonRows } from '../components/HomeSections';
import type { HomeView } from '../components/ViewMenu';
import { useTranslation } from '../ui/i18n';
import { useKnownMachines, useListedMachines } from '../remote/knownMachines';

import { haptic } from '../motion';
import { Enter } from '../components/Motion';
import { chatChips, chatStateLabel, nestedState } from '../presentation/chatChips';
import { OTHER_KEY, factProject, planHome, quietKey, sharedStarts, type PlanSection } from '../presentation/homePlan';
import { useNow } from '../remote/useNow';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useHomeFolds, type HomeFolds } from '../useHomeFolds';

export function ChatList({
  chats,
  failed,
  busy,
  open,
  more,
  find,
  status,
  offline = false,
  openable = true,
  review,
  folds,
  rowMenu,
}: {
  /** What a long press on a row opens its menu with (Pin, Rename, Archive); absent where the chats cannot be acted on now. */
  rowMenu?: RowMenuOwner;
  /** The folds kept above the list; the list keeps its own when absent. */
  folds?: HomeFolds;
  /** `null` while the list loads. */
  chats: ChatListItem[] | null;
  failed: boolean;
  busy: boolean;
  open: (id: string) => void;
  /** Present while the computer has chats after the ones shown. */
  more?: { loading: boolean; load: () => void };
  /** Asks the computer, for a search through the chats that are not loaded; absent while it has none or cannot be asked. */
  find?: Ask;
  /** Whether the computer's list is being read: a search is asked again after each read. */
  status?: ListStatusStore;
  /** The list is the last one read and the computer is away: no state is claimed for any chat. */
  offline?: boolean;
  /** False while the computer is away and not being waited for: the rows say so to a screen reader and open nothing. */
  openable?: boolean;
  /** Opens the quick review of a waiting chat; absent where the chats cannot be answered now, and a waiting row then opens the chat. */
  review?: (id: string) => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const now = useNow();
  const search = useSearchableList();
  // the computers to filter by stay in the menu while the Mac is away, and so does a filter that is on
  const machines = useListedMachines();
  // the Mac sends no machines while it is away, which is when a Host chat's row names its Host
  const named = useKnownMachines();
  const needle = useSyncExternalStore(search.words.subscribe, search.words.get, search.words.get);
  // every letter plans the whole list again: the list follows when there is time, so typing never waits for it
  const sought = useDeferredValue(needle);
  const query = search.open ? sought : '';
  const searching = query.trim() !== '';
  const found = useFoundChats(find, query, status);
  const all = useMemo(() => withFound(chats, found.chats), [chats, found.chats]);
  // the row the menu is for; it stays after the sheet closes so the sheet slides out with its content
  const [held, setHeld] = useState<{ chat: ChatListItem; open: boolean } | null>(null);
  // drawn over the whole screen by the page: the list's own parent is the scroll content, where a sheet would sit at the end of a long list
  const menu = useMemo(
    () =>
      rowMenu && held ? (
        <ChatRowMenu owner={rowMenu} chat={held.chat} open={held.open} close={() => setHeld({ chat: held.chat, open: false })} />
      ) : null,
    [rowMenu, held],
  );
  const inPlace = useHomeOverlay(menu);
  // the folds (sub-chats under their parent, the windows, the layout) are the app's when it holds them, so they outlive a chat being opened
  const own = useHomeFolds();
  const { unfolded, setUnfolded, revealed, reveal, layout, setLayout, computer, setComputer } = folds ?? own;
  const many = !!machines && machines.length > 1;
  const names = useMemo(() => new Map((named ?? []).map((m) => [m.id, m.name])), [named]);
  const plan = useMemo(
    () =>
      all
        ? planHome({
            chats: all,
            layout,
            computer: many ? computer : null,
            search: query,
            now,
            offline,
            revealed,
            computerName: many ? (chat) => names.get(chat.hostId ?? 'local') : undefined,
          })
        : null,
    [all, layout, many, computer, query, now, offline, revealed, names],
  );
  // the header's view menu: the layout, and with two or more computers the filter
  const view = useMemo<HomeView | null>(
    () =>
      chats?.length
        ? {
            layout,
            chooseLayout: setLayout,
            computers: many ? machines.map((m) => ({ id: m.id, name: m.name })) : undefined,
            computer: many ? computer : null,
            chooseComputer: setComputer,
          }
        : null,
    [chats?.length, layout, setLayout, many, machines, computer, setComputer],
  );
  useHomeView(view);
  /** The quick review goes through the chats that are loaded: one the search found opens as a chat. */
  const reviewed = (id: string) => !!review && !!chats?.some((chat) => chat.id === id);
  // `target`: the chat a tap goes to, the row's own unless a sub-chat is what waits for you
  const row = (
    chat: ChatListItem,
    o: {
      nested?: boolean;
      family?: ReturnType<typeof nestedState>;
      parent?: boolean;
      target?: ChatListItem;
      /** Listed under Needs input. */
      needs?: boolean;
      long?: boolean;
    },
  ) => {
    const target = o.target ?? chat;
    const answerable = !offline && target.state === 'waiting' && reviewed(target.id);
    return (
      <ChatRow
        key={chat.id}
        chat={chat}
        now={now}
        offline={offline}
        disabled={!openable}
        // a waiting chat opens its quick review where one can be answered now; a waiting sub-chat too
        quick={answerable}
        nested={o.nested}
        family={o.family ?? null}
        parent={o.parent}
        machines={named}
        longTitle={o.long}
        hold={rowMenu && !offline ? () => (haptic.select(), setHeld({ chat, open: true })) : undefined}
        subtitle={o.nested ? undefined : factProject({ layout, needs: !!o.needs, asks: !!chat.ask }, plan?.labelOf(chat))}
        open={() => (answerable ? review! : open)(target.id)}
      />
    );
  };
  /** The sub-chat a parent's row is waiting through ("A sub-chat needs you"): the one a tap should go to; none when the parent waits itself. */
  const waitingChild = (chat: ChatListItem, family: ChatListItem[]) =>
    chatChips(chat, now, offline).state === 'needsYou'
      ? undefined
      : family.find((child) => chatChips(child, now, offline).state === 'needsYou');
  /** A chat with the sub-chats it started folded under it behind a count (all shown while searching). */
  const placed = (chat: ChatListItem, needs: boolean, long: boolean) => {
    const family = plan?.nested.get(chat.id);
    if (!family) return row(chat, { needs, long });
    const shown = searching || unfolded.includes(chat.id);
    const urgent = nestedState(family, now, offline);
    return (
      <View key={chat.id}>
        <View>
          {row(chat, { parent: true, family: urgent, target: waitingChild(chat, family), needs, long })}
          <FamilyFold
            count={family.length}
            open={shown}
            state={urgent ? chatStateLabel(urgent) : null}
            disabled={searching}
            onPress={() => {
              haptic.select();
              setUnfolded((old) => (old.includes(chat.id) ? old.filter((k) => k !== chat.id) : [...old, chat.id]));
            }}
          />
        </View>
        {/* shown sub-chats fade in, as the baseline's fold does */}
        {shown && (
          <FamilyLine>
            {family.map((child) => (
              <Enter key={child.id}>{row(child, { nested: true })}</Enter>
            ))}
          </FamilyLine>
        )}
      </View>
    );
  };
  const rows = (list: ChatListItem[], needs: boolean) => {
    const long = sharedStarts(list);
    return list.map((chat, i) => (
      <Fragment key={chat.id}>
        {i > 0 && <Separator />}
        {placed(chat, needs, long.has(chat.id))}
      </Fragment>
    ));
  };
  const toggle = (key: string, on: boolean) => reveal(key, on ? 0 : 1);
  const titleOf = (s: PlanSection<ChatListItem>) =>
    s.key === 'needs'
      ? t('homeList.needsInput')
      : s.key === 'working'
        ? t('homeList.working')
        : s.key === 'done'
          ? t('homeList.done')
          : (s.title ?? undefined);
  const section = (s: PlanSection<ChatListItem>, title = titleOf(s)) => (
    <View key={s.key}>
      {title && (
        <SectionTitle
          title={title}
          hint={s.hint}
          action={s.review && reviewed(s.rows[0].id) ? { label: t('homeList.review'), onPress: () => review!(s.rows[0].id) } : undefined}
        />
      )}
      {rows(s.rows, s.key === 'needs')}
      {s.quiet && (
        <>
          <Separator />
          <FoldRow
            label={t('homeList.quiet', { n: s.quiet.count })}
            of={title}
            open={s.quiet.open}
            onPress={() => toggle(quietKey(s.key), s.quiet!.open)}
          />
          {s.quiet.open && rows(s.quiet.rows, false)}
        </>
      )}
      {s.foot && (
        <>
          <Separator />
          <FoldRow
            label={s.foot.kind === 'more' ? t('homeList.showMore', { n: s.foot.count }) : t('homeList.showLess')}
            of={title}
            onPress={() => reveal(s.key, s.foot?.kind === 'more' ? s.more : 0)}
          />
        </>
      )}
    </View>
  );
  const none = (words: string) => (
    <Text style={{ ...typo.subhead, color: theme.ink2, paddingHorizontal: HOME_EDGE, paddingTop: 24 }}>{words}</Text>
  );
  return (
    <View>
      {!plan && !failed ? (
        <SkeletonRows />
      ) : !plan || (failed && chats?.length === 0) ? (
        none(t('homeList.loadFailed'))
      ) : plan.listed.length === 0 && !plan.other ? (
        !found.looking && !found.why && none(searching ? t('homeList.noMatch') : t('homeList.empty'))
      ) : (
        <>
          {plan.sections.map((s) => section(s))}
          {plan.other && (
            <View>
              <Separator />
              <FoldRow
                label={t('homeList.otherProjects', { n: plan.other.count })}
                open={plan.other.open}
                onPress={() => toggle(OTHER_KEY, plan.other!.open)}
              />
              {plan.other.open && plan.other.sections.map((s) => section(s))}
            </View>
          )}
        </>
      )}
      {found.looking && none(t('homeList.searching'))}
      {found.why && none(found.why)}
      {found.more && none(t('homeList.moreMatch'))}
      {more && !!plan && !found.all && <LoadMoreChats loading={more.loading} disabled={busy} onPress={more.load} />}
      {inPlace}
    </View>
  );
}
