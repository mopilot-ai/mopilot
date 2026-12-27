// The home screen at the bottom of the stack (design-v2 6.1): the header discs over a list that fades under them, the large title "Chats" with its one state line, the view menu and search in a glass capsule, and the new-chat capsule that is there from the first frame.
import { useRef, useState, type ReactNode } from 'react';
import { Platform, RefreshControl, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type ChatSearch, ChatSearchProvider } from '../components/ChatSearch';
import { ChatSearchField } from '../components/ChatSearchField';
import { DrawerFrame } from '../components/Drawer';
import { ComputerSheet } from '../components/ComputerSheet';
import { HomeOverlayContext, HomeViewContext } from '../components/HomeOverlay';
import { DiskFullCard } from '../components/DiskFullCard';
import { HOME_EDGE } from '../components/HomeSections';
import { Icon, MenuGlyph } from '../components/Icon';
import { CAPSULE_HEIGHT, NewChatCapsule } from '../components/NewChatCapsule';
import { type HomeView, ViewMenu } from '../components/ViewMenu';
import type { SettingsStart } from '../remote/useSettingsRoute';
import { Tap } from '../ui/ds/Tap';
import { EdgeBlur, FadeGradient } from '../ui/ds/Fade';
import { Glass, GLASS_SIZE, GlassButton } from '../ui/ds/Glass';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { usePerfRender } from '../perfLog';
import { useKeyboardUp } from '../useKeyboardUp';
import type { ReactElement } from 'react';

/** The drawer's content, given the way to close it; absent until there is an account to show it for (signing in, loading). */
export type HomeDrawer = (leave: () => void) => ReactNode;

/** The room round the header discs, the dot before the state line, and the space the list leaves under the capsule's fade. */
const HEADER_PAD = 8;
/** The title starts this far under the discs (design-v2 section 4: about 8 under them, the title box having its own leading). */
const TITLE_GAP = 4;
const DOT = 6;
const CAPSULE_GAP = 8;
const BOTTOM_FADE = 24;
/** The title grows with Dynamic Type only this far before the page scrolls it, as the header's does. */
const TITLE_SCALE_MAX = 1.3;

/** Over the end of the list: its fade and the new chat capsule. Both step aside while something on the list is typed (a waiting message is changed there): on a small phone they lay over its Save. */
function ListFoot({ height, foot, capsule }: { height: number; foot: number; capsule?: () => void }) {
  // asked here, not in the home: the keyboard of a chat over it draws this alone
  const typing = useKeyboardUp() && !!capsule;
  if (typing) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}>
      {/* gone under the capsule, as in a chat: half a line of a row showed between it and the edge of the screen */}
      <FadeGradient edge="bottom" size={height} peak={1} testID="home-bottom-fade" />
      {capsule && (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: HOME_EDGE, right: HOME_EDGE, bottom: foot }}>
          <NewChatCapsule open={capsule} />
        </View>
      )}
    </View>
  );
}

export function Home({
  drawer,
  refresh,
  newSession,
  line,
  page: openPage,
  storageFull = false,
  notice,
  children,
}: {
  /** What is wrong with the connection, under the page's title: the header keeps its height. */
  line?: string | null;
  /** Opens a page of Settings; with it the line under the title opens what is known of the computer. */
  page?: (start: SettingsStart) => void;
  /** This phone cannot save: a card at the top says so (the caller reads it from the error line: isOutOfSpace). */
  storageFull?: boolean;
  /** What stands over the list for a moment, above the capsule: a chat was archived. */
  notice?: ReactNode;
  drawer?: HomeDrawer;
  refresh?: { pulling: boolean; run: () => void };
  /** The new-chat capsule's tap; absent only where no account is signed in. */
  newSession?: () => void;
  children: ReactNode;
}) {
  usePerfRender('Home');
  const theme = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const scroller = useRef<ScrollViewInstance>(null);
  const [wanted, setOpen] = useState(false);
  // what the list puts over the whole screen (its row menu), outside the scroll content
  const [overlay, setOverlay] = useState<ReactNode>(null);
  const [details, setDetails] = useState(false);
  // what the list offers the header's view menu
  const [view, setView] = useState<HomeView | null>(null);
  // a drawer that goes away (sign-out) is closed, so the next account does not find it open
  if (wanted && !drawer) setOpen(false);
  const open = wanted && !!drawer;
  const close = () => setOpen(false);
  const head = insets.top + HEADER_PAD + GLASS_SIZE + TITLE_GAP;
  const foot = Math.max(insets.bottom + HEADER_PAD, 14);
  const toTop = () => scroller.current?.scrollTo({ y: Platform.OS === 'ios' ? -head : 0, animated: false });
  const page = (search: ChatSearch): ReactElement => {
    // a search has the page to itself: no title, no cards, no capsule, only what it finds
    const capsule = search.open ? undefined : newSession;
    const bottom = foot + (search.open ? 0 : CAPSULE_HEIGHT + CAPSULE_GAP);
    const filter = view?.computers?.find((c) => c.id === view.computer);
    return (
      // the drawer's frame keeps the page clear of the bars; this page runs under them and fades there instead
      <View style={{ flex: 1, backgroundColor: theme.bg, marginTop: drawer ? -insets.top : 0, marginBottom: drawer ? -insets.bottom : 0 }}>
        <ScrollView
          ref={scroller}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // iOS keeps the list below the header by an inset, not by padding: the system's soft edge draws only where content slides under it, so the title at rest stays sharp
          {...(Platform.OS === 'ios'
            ? {
                contentInset: { top: head },
                contentOffset: { x: 0, y: -head },
                scrollIndicatorInsets: { top: head },
                contentInsetAdjustmentBehavior: 'never' as const,
              }
            : {})}
          contentContainerStyle={{ paddingTop: Platform.OS === 'ios' ? 0 : head, paddingBottom: bottom + BOTTOM_FADE }}
          refreshControl={
            refresh ? <RefreshControl refreshing={refresh.pulling} onRefresh={refresh.run} progressViewOffset={head} /> : undefined
          }
        >
          <View style={{ paddingHorizontal: HOME_EDGE }}>
            {!search.open && (
              <Text
                accessibilityRole="header"
                maxFontSizeMultiplier={TITLE_SCALE_MAX}
                style={{ ...typo.largeTitleSemibold, color: theme.ink }}
              >
                {t('homeList.title')}
              </Text>
            )}
            {!!line && !search.open && (
              <Tap
                accessibilityRole="button"
                accessibilityLabel={openPage ? `${line}, ${t('computer.details')}` : line}
                accessibilityLiveRegion="polite"
                disabled={!openPage}
                onPress={() => setDetails(true)}
                hitSlop={{ top: 8, bottom: 14 }}
                style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 8, paddingTop: 4 }}
              >
                <View style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: theme.ink2 }} />
                <Text numberOfLines={1} style={{ flexShrink: 1, ...typo.footnote, color: theme.ink2 }}>
                  {line}
                </Text>
                {openPage && <Text style={{ ...typo.footnote, color: theme.accent }}>{t('computer.details')}</Text>}
              </Tap>
            )}
            {filter && view && (
              <Tap
                accessibilityRole="button"
                accessibilityLabel={t('homeList.clearFilter')}
                onPress={() => view.chooseComputer(null)}
                style={{ alignSelf: 'flex-start', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <Text style={{ ...typo.footnote, color: theme.ink2 }}>{filter.name}</Text>
                <Icon name="xmark" glyph="×" size={12} color={theme.ink2} />
              </Tap>
            )}
          </View>
          {storageFull && !search.open && <DiskFullCard />}
          {children}
        </ScrollView>
        {/* the header comes after the list in the tree but over it; the list's top fades under the discs */}
        <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: head }}>
          <EdgeBlur edge="top" size={head} scroller={scroller}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: insets.top + HEADER_PAD,
                paddingHorizontal: HOME_EDGE,
                gap: 8,
              }}
            >
              {search.open ? (
                <ChatSearchField search={search} toTop={toTop} />
              ) : drawer ? (
                <GlassButton label={t('homeList.openMenu')} onPress={() => setOpen(true)}>
                  <MenuGlyph />
                </GlassButton>
              ) : (
                <View />
              )}
              {!search.open && drawer && (view || search.listed) && (
                <Glass shape="capsule" interactive>
                  {view && <ViewMenu view={view} />}
                  {search.listed && (
                    <Tap
                      accessibilityRole="button"
                      accessibilityLabel={t('homeList.search')}
                      onPress={() => (toTop(), search.show())}
                      feel="none"
                      style={{ width: GLASS_SIZE, height: GLASS_SIZE, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Icon name="magnifyingglass" glyph="⌕" size={20} color={theme.ink} />
                    </Tap>
                  )}
                </Glass>
              )}
            </View>
          </EdgeBlur>
        </View>
        <ListFoot height={bottom + BOTTOM_FADE} foot={foot} capsule={capsule} />
        <View pointerEvents="box-none" style={{ position: 'absolute', left: HOME_EDGE, right: HOME_EDGE, bottom, alignItems: 'center' }}>
          {notice}
        </View>
        {overlay}
        {openPage && <ComputerSheet open={details} onClose={() => setDetails(false)} page={openPage} />}
      </View>
    );
  };
  // the provider wraps the drawer too, so the drawer's search circle opens the list's search
  return (
    <HomeOverlayContext.Provider value={setOverlay}>
      <HomeViewContext.Provider value={setView}>
        <ChatSearchProvider>
          {(search) =>
            drawer ? (
              <DrawerFrame open={open} close={close} show={() => setOpen(true)} drawer={drawer(close)}>
                {page(search)}
              </DrawerFrame>
            ) : (
              <View style={{ flex: 1, backgroundColor: theme.bg }}>{page(search)}</View>
            )
          }
        </ChatSearchProvider>
      </HomeViewContext.Provider>
    </HomeOverlayContext.Provider>
  );
}
