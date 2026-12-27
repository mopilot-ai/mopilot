// Mobile Remote's account, computer and chat navigation, backed by the shared runtime.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import type { FirstMessage, MobileRuntime, MobileSnapshot } from './contracts';
import { ScreenFrame } from './components/ui';
import { NativeStack } from './components/NativeStack';
import { HomeRoute, useHomeActions } from './screens/HomeRoute';
import { stackOf, type NavState, type Route } from './stack';
import { chatListKey, chatPairOf, useChatList, useLastPair } from './useChatList';
import { useChatStackProps } from './useChatStackProps';
import { OpenChatListWatcher } from './OpenChatListWatcher';
import { useHomeFolds } from './useHomeFolds';
import { PairingRoute } from './screens/PairingRoute';
import { usePairingSheet } from './usePairingSheet';
import { usePhoneInvite } from './usePhoneInvite';
import { ReviewHost } from './components/ReviewHost';
import { watchSnapshots, withoutOutbox } from './outboxView';
import { ChatRoute } from './screens/ChatRoute';
import { ScreenBoundary } from './components/ScreenBoundary';
import { lastArchived } from './components/UndoArchive';
import { Settings } from './screens/Settings';
import { deleteThenLeave } from './components/DeleteAccount';
import { useOpenChat, usePushUi } from './push/usePushUi';
import type { PushController } from './push/controller';
import { useTappedTarget } from './push/useTappedTarget';
import { MomoEntry, type MomoFocus } from './screens/momoPhone/MomoEntry';
import { useMomoAccess } from './momo/useMomoAccess';
import type { MomoCache } from './momo/cache';
import type { PagedChatCache } from './remote/pageCache';
import { NewChatRoute } from './screens/NewChatRoute';
import { useSessionStart } from './useSessionStart';
import { Starting } from './screens/Starting';
import { Review } from './screens/Review';
import { Scheduled } from './screens/Scheduled';
import { Terminal } from './screens/Terminal';
import { MacLinkProvider } from './macLink';
import { ChatLinkContext } from './chatLinks';
import { useResolved } from './useResolved';
import { useChatTrail } from './useChatTrail';
import type { Media } from './platform/media';
import { createDraftStore, draftKey, startDraft } from './presentation/drafts';
import { forgetComputer, leaveAccount, phoneHomeRows } from './accountLeave';
import type { PictureCache } from './presentation/pictureCache';
import { useDiskCaches } from './remote/useDiskCaches';
import { homeTaps, useHostWaiting, useStartedChats } from './remote/useHostWaiting';
import { useAwayNewChat } from './remote/useAwayNewChat';
import { useRelinked } from './remote/relinked';
import { useOpenPages } from './useOpenPages';
import { useSpokenLink } from './useSpokenLink';
import { momoComputers, useSettingsRoute } from './remote/useSettingsRoute';
/** Where a chat runs, for its navigation bar: its agent and its project. */
const owner = (snapshot: MobileSnapshot) => JSON.stringify([snapshot.user?.id, snapshot.selectedPair, snapshot.generation]);
/** `media` (photos, camera, voice) and new chats are offered only where the app supplies it; `momo` where MoMo is wired. */
export function MobileApp({
  runtime,
  media,
  momo: momoSetup,
  rows: rowsSetup,
  lists: listsSetup,
  pictures: picturesSetup,
  keptDrafts,
  push,
  appearance,
  haptics,
  developer,
  homeLayout,
  version,
  phoneName,
  devEndpoints,
}: {
  runtime: MobileRuntime;
  media?: Media;
  momo?: { cache: Promise<MomoCache | null> };
  rows?: Promise<PagedChatCache | null>; // the sealed copy of each chat's last rows, so an opened chat paints from disk
  lists?: Parameters<typeof useChatList>[0]['lists']; // the sealed last chat list per computer: the list paints from disk at launch
  pictures?: Promise<PictureCache | null>; // the sealed thumbnails of attached pictures: a chat reopened draws them at once
  keptDrafts?: Promise<import('./presentation/keptDrafts').DraftKeeper | null>; // what was typed and not sent, sealed on the phone: there again after iOS ended the app
  push?: PushController;
  appearance?: import('./appearance').AppearanceControl;
  haptics?: import('./haptics').HapticsControl;
  developer?: boolean; // a development build: the performance log shows its developer-only rows
  homeLayout?: import('./homeLayout').HomeLayoutControl; // the saved By project / By state choice of the Chats home
  version?: string; // shown under Settings › About
  phoneName?: string;
  devEndpoints?: { relayUrl: string; accountOrigin: string }; // the relay and account of a dev-override build; absent otherwise
}) {
  const pushUi = usePushUi(push);
  const [state, setState] = useState<MobileSnapshot>(() => withoutOutbox(runtime.snapshot()));
  const [drafts] = useState(() => createDraftStore(keptDrafts));
  const { invite, host, momo: momoInvited } = usePhoneInvite(runtime, state.user?.id);
  const { creating, asked, landing, starting, sending, openStart, closeNewChat, createChat, firstFor, newChatKey } = useSessionStart(state);
  const hasDirectHost = (runtime.direct?.phones.records().length ?? 0) > 0;
  const [pairing, setPairing] = usePairingSheet(state, invite === 'invited' || invite === 'unknown', landing.arrive, hasDirectHost);
  const { settings, setSettings, settingsPage, closeSettings, openMachine, openNewChat, openPage } = useSettingsRoute();
  const online = state.phase === 'online';
  const awayNewChat = useAwayNewChat(runtime, !!state.user && !online, openNewChat, () => setSettings(true));
  // Settings belongs to the account that opened it: no account, or another one, starts at the home list
  const accountId = state.user?.id;
  const [settingsFor, setSettingsFor] = useState(accountId);
  if (settingsFor !== accountId) {
    setSettingsFor(accountId);
    closeSettings();
  }
  const { chat, trail, ask, show: showChat, push: pushChat, pop: popChat, clear: clearChat } = useChatTrail();
  const openChatFromSettings = (id: string, sent?: FirstMessage) => (closeSettings(), sent && openStart(id, sent), showChat(id));
  const hostWaiting = useHostWaiting(runtime, !chat && !settings);
  const started = useStartedChats(runtime);
  const [momo, setMomo] = useState<Promise<MomoCache | null> | null>(null);
  const [momoFocus, setMomoFocus] = useState<MomoFocus | null>(null);
  const momoDraft = draftKey(state.user?.id, 'momo', 'momo');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pulling, setPulling] = useState(false); // the pull to refresh is spinning (not any other action that holds the screen busy)
  useSpokenLink(state);
  const lifetime = useRef(0);
  // the computer the connection was last up to, for the banner's one-tap reconnect
  const lastPair = useLastPair(state.selectedPair, state.pairs);
  const chatPair = chatPairOf(state, lastPair.current);
  const reads = useRef(0);
  const actions = useRef(0);
  // the list belongs to an account and a computer: it stays, as the last one read, while that computer is away
  const listKey = chatListKey(state, lastPair.current);
  const homeFolds = useHomeFolds(homeLayout);
  const list = useChatList({ runtime, lifetime, reads, owner: () => owner(runtime.snapshot()), key: listKey, setError, lists: listsSetup });
  const { chats: listedChats, display: chats, more: moreChats, loadMore } = list;
  // a computer being waited for, or a list painted from disk before the first connection, keeps the open pages; what they show is read again when it is back
  const waiting = (state.phase === 'offline' && !!state.reconnect) || (state.phase === 'ready' && !!chats);
  const kept = online || waiting;
  const pages = useOpenPages({ runtime, computer: chatPair, kept, chat, clearChat });
  const { reviewing, setReviewing, mirror, setMirror, scheduled, setScheduled, reviewId, setReviewId, reach } = pages;
  // a chat named in a reply opens over the one it is in, and Back returns there; a link to the open chat stays put (`selected`: words a side chat quotes in its composer)
  const openLinkedChat = (id: string, selected?: string) => (
    startDraft(drafts.of(draftKey(state.user?.id, chatPair, id)), selected), setReviewId(null), pushChat(id, reviewId ?? undefined)
  );
  const taps = homeTaps(hostWaiting, online, runtime, chats, openMachine, showChat, setReviewId);
  const rowCache = useResolved(rowsSetup);
  const pictureCache = useResolved(picturesSetup);
  useDiskCaches({
    rowCache,
    pictureCache,
    chats: listedChats,
    whole: list.fresh && !list.more,
    account: state.user?.id,
    pair: state.selectedPair,
  });
  useEffect(() => {
    const life = ++lifetime.current;
    let lastOwner = owner(runtime.snapshot());
    setState(withoutOutbox(runtime.snapshot()));
    const off = watchSnapshots(runtime, (next) => {
      if (life !== lifetime.current) return;
      if (owner(next) !== lastOwner) {
        lastOwner = owner(next);
        ++reads.current;
        ++actions.current;
        setBusy(false);
        setError(null);
      }
      setState(next);
    });
    void runtime.start().catch((e) => {
      if (life === lifetime.current) setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      ++lifetime.current;
      ++reads.current;
      ++actions.current;
      off();
    };
  }, [runtime]);
  const stateOwner = owner(state);
  const over = () => (closeSettings(), setScheduled(false), setReviewId(null), setReviewing(false), setMirror(null), closeNewChat());
  useTappedTarget({
    ...{ push, target: pushUi.target, runtime, state, kept, momoInvited, momo: momoSetup, drafts },
    openMomo: (cache, focus) => (over(), setMomo(cache), setMomoFocus(focus)),
    openChat: (id) => (over(), setMomo(null), showChat(id)),
  });
  const momoAllowed = useMomoAccess(runtime, !!momoSetup, online);
  const directMomo = momoInvited === true && hasDirectHost;
  const momoReachable = online || state.phase === 'offline' || (state.phase === 'ready' && directMomo);
  useEffect(() => {
    if (state.phase !== 'online') {
      ++reads.current;
      list.leave(state.phase === 'offline' || state.phase === 'ready');
      return;
    }
    void list.read(true, stateOwner);
    return () => {
      ++reads.current;
    };
  }, [list.read, list.leave, state.phase, stateOwner]);
  // the list is read on connect and by pull-to-refresh, and again each time the open chat changes (OpenChatListWatcher, kept after the screens so chat.follow goes first)
  const reread = useCallback(() => void list.read(false, stateOwner), [list.read, stateOwner]);
  useRelinked(runtime, reread);
  useEffect(() => {
    if (!momoReachable) setMomo(null);
  }, [momoReachable]);
  // leaves the account on this phone: the push registration, the session, and the saved MoMo memory that belongs to the account
  const leave = () =>
    leaveAccount({
      push,
      runtime,
      drafts,
      rowCache,
      listCache: list.cache,
      pictureCache,
      momoCache: momoSetup?.cache,
      phoneHome: phoneHomeRows,
    });
  async function run(fn: () => Promise<void>) {
    const life = lifetime.current;
    const key = owner(runtime.snapshot());
    const action = ++actions.current;
    const current = () => life === lifetime.current && action === actions.current && key === owner(runtime.snapshot());
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: unknown) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setBusy(false);
    }
  }
  // Refresh holds the busy state, so "Load more chats" waits: a page asked for the old list would otherwise land on the new one
  async function refresh() {
    setPulling(true);
    try {
      // away there is nothing to read: the pull tries the computer, and the list is read when it answers
      await run(() => (online ? list.read(false, owner(runtime.snapshot())) : reach()));
    } finally {
      setPulling(false);
    }
  }
  const momoOpen = !!momo && momoReachable;
  const settingsOpen = !momoOpen && settings && !!state.user;
  const inFlow = !momoOpen && !settingsOpen && (scheduled || (creating && !!media && kept) || (!!chat && kept));
  useOpenChat(push, state.selectedPair, inFlow ? chat : null);
  const pairingScreen = pairing && !state.pendingPair && !state.pairingCommit;
  // the header every screen of the open chat shares: its title and where it runs, and the ⋯ that opens Changes and Terminal
  const closeChat = () => {
    popChat();
    setReviewing(false);
    setMirror(null);
  };
  // archived here, from the home or from its own page: no longer among the chats this phone started, and the home offers to bring it back
  const archivedHere = (chatId: string) => (list.forgetStart(chatId), lastArchived.set({ chatId, pair: state.selectedPair }));
  const topChat = chat;
  const stack = useChatStackProps({
    runtime,
    chats,
    chat,
    trail,
    online,
    setReviewing,
    setMirror,
    forget: archivedHere,
    close: closeChat,
    refresh: () => void refresh(),
    openPage,
  });
  // one flow at a time, as a native stack over the home list; each flag already accounts for the connection
  const nav: NavState = {
    momo: momoOpen,
    settings: settingsOpen,
    newChat: creating && (asked || (!!media && kept)),
    starting: media && kept ? starting?.id : undefined,
    scheduled: scheduled && kept,
    answer: chats && kept ? reviewId : null,
    chat: kept ? chat : null,
    trail,
    top: chat && kept ? (reviewing ? 'review' : mirror) : null,
    pairing: pairingScreen,
  };
  // the system took a screen away (a swipe back, a sheet pulled down): the state follows
  const popped = (route: Route) => {
    if (route.kind === 'momo') setMomo(null);
    else if (route.kind === 'settings') closeSettings();
    else if (route.kind === 'starting') sending(null);
    else if (route.kind === 'newChat') closeNewChat();
    else if (route.kind === 'scheduled') setScheduled(false);
    else if (route.kind === 'answer') {
      setReviewId(null);
      void refresh();
    } else if (route.kind === 'chat') closeChat();
    else if (route.kind === 'review') setReviewing(false);
    else if (route.kind === 'terminal') setMirror(null);
    else if (route.kind === 'pairing') setPairing(false);
  };
  // what the chats home does in the app, through functions that stay the same: the home is drawn again only when what it shows changed
  const homeAct = useHomeActions({
    open: taps.open,
    review: taps.review,
    showChat,
    momo: () => momoSetup && (setMomoFocus(null), setMomo(momoSetup.cache)),
    scheduled: () => setScheduled(true),
    settings: () => (setError(null), setSettings(true)),
    page: openPage,
    createChat,
    away: () => awayNewChat?.(),
    pair: () => setPairing(true),
    signOut: () => void run(leave),
    run,
    refresh: () => void refresh(),
    loadMore: () => listedChats && !list.status.get().reading && void loadMore(listedChats),
    archived: archivedHere,
  });
  const render = (route: Route) => {
    if (route.kind === 'momo')
      return (
        <MomoEntry
          runtime={runtime}
          state={state}
          cache={momo!}
          {...{ accountInvited: momoInvited, focus: momoFocus, media, computers: momoComputers(setMomo, openMachine, setPairing) }}
          back={() => setMomo(null)}
          drafts={drafts.of(momoDraft)}
        />
      );
    if (route.kind === 'settings')
      return (
        <Settings
          uninvited={invite === 'uninvited'}
          runtime={runtime}
          state={state}
          push={push}
          pushUi={pushUi}
          appearance={appearance}
          haptics={haptics}
          developer={developer}
          busy={busy}
          error={error}
          version={version}
          devEndpoints={devEndpoints}
          start={settingsPage}
          machineChats={{ list: chats, open: openChatFromSettings }}
          home={() => closeSettings()}
          pair={() => {
            closeSettings();
            setPairing(true);
          }}
          connect={(pairId) => {
            void run(() => runtime.reconnect(pairId));
          }}
          remove={(pairId) => {
            void run(async () => {
              await runtime.unpair(pairId);
              await forgetComputer(pairId, { drafts, caches: [rowCache, list.cache, pictureCache] });
            });
          }}
          signOut={() => void run(leave)}
          // the account is deleted at the service first; the phone then leaves as Sign out does (a failure stays on the Delete card); busy meanwhile, and not signed out if another account's by then
          deleteAccount={async (confirm) => {
            const key = owner(runtime.snapshot());
            setBusy(true);
            try {
              await deleteThenLeave(confirm, {
                deleteAccount: (c) => runtime.deleteAccount(c),
                leave: async () => (key === owner(runtime.snapshot()) ? leave() : undefined),
              });
            } finally {
              setBusy(false);
            }
          }}
        />
      );
    if (route.kind === 'newChat')
      return (
        <NewChatRoute
          {...{ state, runtime, media, busy, error, run, focus: landing.focus }}
          drafts={drafts.of(newChatKey)}
          close={closeNewChat}
          pair={() => setPairing(true)}
          computers={() => setSettings(true)}
          sending={sending}
          created={list.rememberStart}
          open={(id, sent) => {
            openStart(id, sent);
            showChat(id);
            void refresh();
          }}
        />
      );
    if (route.kind === 'starting') return <Starting text={starting!.text} pictures={starting!.pictures} back={() => sending(null)} />;
    if (route.kind === 'answer')
      return (
        <ReviewHost
          runtime={runtime}
          chats={chats!}
          id={reviewId!}
          go={setReviewId}
          openChat={showChat}
          askChanges={showChat}
          done={() => void refresh()}
        />
      );
    if (route.kind === 'scheduled') return <Scheduled key={state.generation} runtime={runtime} back={() => setScheduled(false)} />;
    if (route.kind === 'pairing')
      return (
        <PairingRoute {...{ runtime, user: state.user, name: phoneName, host, setOpen: setPairing }} signOut={() => void run(leave)} />
      );
    if (route.kind === 'home')
      return (
        <HomeRoute
          {...{
            state,
            runtime,
            push,
            pushUi,
            devEndpoints,
            chats,
            started,
            hostWaiting,
            uninvited: invite === 'uninvited',
            error,
            busy,
            pulling,
          }}
          folds={homeFolds}
          fresh={list.fresh}
          waiting={waiting}
          hasMedia={!!media}
          hasMomo={!!(momoSetup && (momoAllowed || directMomo))}
          hasDirectHost={hasDirectHost}
          hasAway={!!awayNewChat}
          hasMore={!!moreChats}
          status={list.status}
          act={homeAct}
        />
      );
    // the chat and its screens: what is left are the routes that carry their chat
    const chat = route.chatId;
    if (route.kind === 'review')
      return (
        <Review
          key={`${state.generation}:${chat}`}
          runtime={runtime}
          chatId={chat}
          {...stack.navFor(chat)}
          back={() => setReviewing(false)}
        />
      );
    if (route.kind === 'terminal')
      return (
        <Terminal
          key={`${state.generation}:${chat}`}
          runtime={runtime}
          chatId={chat}
          {...stack.navFor(chat)}
          back={() => setMirror(null)}
        />
      );
    if (route.kind === 'chat')
      return (
        <ScreenBoundary key={`${state.user?.id}:${chatPair}:${chat}`} back={closeChat}>
          <ChatRoute
            pair={state.selectedPair ?? lastPair.current}
            media={media}
            {...stack.navFor(chat)}
            changed={stack.changed}
            archived={stack.archivedOf(chat)}
            where={stack.where}
            runtime={runtime}
            chatId={chat}
            askChanges={chat === topChat ? ask : null}
            {...{ push, pushUi, chats, fresh: list.fresh }}
            first={firstFor(chat)}
            back={stack.back}
            // the chat's own rows and draft, kept by the computer it is on: while that computer is away, the last one selected
            historyKey={draftKey(state.user?.id, chatPair, chat)}
            rowCache={rowCache}
            offline={waiting}
            drafts={drafts.of(draftKey(state.user?.id, chatPair, chat))}
          />
        </ScreenBoundary>
      );
  };
  return (
    <ScreenFrame>
      <StatusBar style="auto" />
      {/* one Mac link for every screen: a gray glyph, an Offline chip, a queued note or a disabled approval read it */}
      <MacLinkProvider state={state} runtime={runtime}>
        {/* a chat named in a reply opens on top of the one it is in, as a chat opened from the list */}
        <ChatLinkContext.Provider value={openLinkedChat}>
          <NativeStack routes={stackOf(nav)} render={render} popped={popped} />
        </ChatLinkContext.Provider>
      </MacLinkProvider>
      <OpenChatListWatcher
        {...{ chat, chats: listedChats, loadMore, reread, status: list.status }}
        knownTitle={chats !== listedChats && chats?.some((row) => row.id === chat)}
        more={moreChats}
        online={online}
      />
    </ScreenFrame>
  );
}
