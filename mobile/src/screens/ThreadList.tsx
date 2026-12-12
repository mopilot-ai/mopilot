// The part of a followed chat that draws its rows: it reads the thread from the store, so a streamed delta redraws this list and the live row, not the chat screen around it.
import { type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react';
import { RecycledTranscript, type RecycledHandle } from '../components/RecycledTranscript';
import { bottomInset, chipInset, chipOverlay } from '../presentation/overlayInset';
import { useRecycledList } from '../presentation/recycledList';
import { ScrollView, Text, View } from 'react-native';
import type { MobileRuntime } from '../contracts';
import { useStyles } from '../components/ui';
import { EarlierRow } from '../components/EarlierRow';
import { SelectionActions } from '../sideChat';
import type { DraftHandle } from '../presentation/drafts';
import { TranscriptBlocks } from '../components/TranscriptBlocks';
import { ChangesChip, TurnLine } from '../components/TurnLine';
import { ChatCards } from '../components/ChatCards';
import { savedCount } from '../presentation/heldRows';
import { displayRows, keyedRows } from '../presentation/thread';
import { expectReply } from '../presentation/liveWatchDevice';
import { pendingAgentSwitch } from '../remote/controls';
import type { Owned } from '../remote/client';
import { useTurnClock } from '../remote/useTurnClock';
import { ChatTopStatus } from '../components/ChatTopStatus';
import { FindBar } from '../components/FindBar';
import type { useChatFind } from '../remote/useChatFind';
import type { PagedChatCache } from '../remote/pageCache';
import type { useEarlier } from '../remote/useEarlier';
import type { useCards } from '../remote/useCards';
import { useBlockWindow } from '../remote/useBlockWindow';
import { useRearmOnSwap } from '../remote/useOpenHold';
import { useShownRows } from '../remote/useShownRows';
import { useSwapPhase } from '../remote/useSwapPhase';
import { useFollowEnd } from '../remote/useFollowEnd';
import { useQuiet } from '../remote/useQuiet';
import { QueuedMessages, queueCalls } from '../components/QueuedMessages';
import { MacQueue } from '../components/MacQueue';
import { useQueueLine } from '../presentation/queueLine';
import { retryTurn } from '../presentation/retryTurn';
import { usePendingMessages, usePreviewedRows } from '../presentation/useSentMessages';
import { Notice } from '../components/Notice';
import { useSavedLine } from '../components/SavedLine';
import { machineQueuedLine } from '../remote/hostChat';
import { FollowOverlays } from '../components/FollowOverlays';
import { initialSent, withSent, unrecordedQueue, type Sent, type FirstMessage } from '../presentation/sentMessages';
import { chatV2 } from '../ui/chatFlag';
import { EdgeFade } from '../ui/transcript/EdgeFade';
import { copyText } from '../platform/clipboard';
import { usePerfRender } from '../perfLog';
import type { QueuedSend } from '../outbox';
import type { SavedChanges } from '../presentation/threadCache';
import type { ChatControls } from '../remote/controls';
import { type ThreadStore, useThreadView } from '../remote/threadStore';

/** What the chat screen asks of its list: the list owns the rows, the pending sends and the scroll, which a send must reach. */
export type ListHandle = {
  /** A message was sent from the screen: the list shows it as a pending bubble and pins it. */
  sent(id: string, text: string, pictures: NonNullable<Parameters<typeof withSent>[5]>, identity: unknown): void;
};

export function ThreadList({
  store,
  link,
  owner,
  runtime,
  request,
  chatId,
  offline,
  historyKey,
  rowCache,
  earlier,
  cards,
  find,
  gone,
  lost,
  error,
  reconnecting,
  unconfirmed,
  refresh,
  setError,
  queued,
  via,
  first,
  notify,
  review,
  switchPending,
  controls,
  drafts,
  lines,
  hostId,
  onScreen,
  handle,
  lift,
  floating,
}: {
  store: ThreadStore<unknown>;
  link: unknown;
  owner: string;
  runtime: MobileRuntime;
  request: Owned;
  chatId: string;
  offline: boolean;
  historyKey?: string;
  rowCache?: PagedChatCache | null;
  earlier: ReturnType<typeof useEarlier>;
  cards: ReturnType<typeof useCards>;
  find: ReturnType<typeof useChatFind>;
  gone: Parameters<typeof ChatTopStatus>[0]['gone'];
  lost: string | null;
  error: string | null;
  reconnecting: boolean;
  unconfirmed: Parameters<typeof ChatTopStatus>[0]['unconfirmed'];
  refresh: () => void;
  setError: Dispatch<SetStateAction<string | null>>;
  queued: QueuedSend[];
  via: { direct: Parameters<typeof machineQueuedLine>[0]; machineId: string } | null;
  first?: FirstMessage;
  notify?: ReactNode;
  review?: () => void;
  switchPending: boolean;
  controls: ChatControls | null;
  drafts: DraftHandle;
  lines: SavedChanges | null | undefined;
  hostId?: string;
  onScreen: MutableRefObject<number>;
  handle: MutableRefObject<ListHandle | null>;
  /** The floating composer's gap at the bottom of the list, 0 when the composer docks below. */
  lift: number;
  /** The composer drawn over the list's bottom edge (the new screen); null where it docks. */
  floating: ReactNode;
}) {
  usePerfRender('ThreadList');
  const styles = useStyles();
  const { thread, viewThread } = useThreadView(store, owner, link, offline);
  const [sent, setSent] = useState<Sent[]>(() => initialSent(first, queued));
  const follow = useFollowEnd(chatId, cards.waiting, earlier.release);
  // a chat opened: nothing paged back from another one (a read again resets it with the new snapshot, which covers what was paged)
  useEffect(() => {
    void owner;
    earlier.reset();
  }, [owner, earlier.reset]);
  useEffect(() => earlier.fill(thread), [earlier.fill, thread]);
  // an older row is keyed by its identity, the key it has in the snapshot too, so a page joined above (with a message that repeats one shown) leaves the keys of the rows below as they were and a row that moves from the snapshot to the rows above is not mounted again
  const all = useMemo(
    () => (viewThread ? [...earlier.rows.map(earlier.item), ...keyedRows(displayRows(viewThread))] : []),
    [viewThread, earlier.rows, earlier.item],
  );
  // saved rows only: counting a live row asked for one more row at every read again (and the net then read again every 4 s for ever)
  onScreen.current = viewThread ? earlier.rows.length + savedCount(viewThread) : 0;
  const rows = usePreviewedRows(owner, all, sent, queued);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // your message stays as a bubble until the computer's record of it is among the rows
  const { held, linked, visibleQueue, picturesFor } = usePendingMessages(setSent, sent, thread, rows, queued);
  const queueLine = useQueueLine(held, setError);
  const queue = queueCalls(runtime);
  const status = thread?.session.turnStatus;
  const running = ['running', 'inProgress', 'awaitingUser'].includes(status as string);
  const quiet = useQuiet(thread);
  const loaded = thread !== null;
  const tailKey = all.at(-1)?.key ?? '';
  const { clock, tail, since } = useTurnClock({ loaded, status: status as string | undefined, running, rows, tailKey });
  const pending = [...queued, ...held];
  const shownRows = useShownRows({
    rows,
    loaded: !!viewThread,
    running,
    live: loaded,
    away: offline || !!lost || !!gone,
    historyKey,
    rowCache,
    counts: lines,
    linked,
    pending,
  });
  const { saved, shown, changes, turn, waiting, list, folded, toggle, turnRunning } = shownRows;
  rowsRef.current = shown;
  const recycled = useRecycledList();
  const windowed = useBlockWindow(list.blocks, chatId, !viewThread, !offline);
  // the recycled list mounts only the rows on screen, so nothing is held back by a window: every row the phone holds is its data
  const win = recycled ? { ...windowed, shown: list.blocks, hidden: 0 } : windowed;
  const jumps = useRef<RecycledHandle | null>(null);
  const [chipHeight, setChipHeight] = useState(0);
  useRearmOnSwap(follow.hold, win.swaps);
  const savedLine = useSavedLine(chatId, !thread && !!rowCache?.pages && shown.length > 0 && (offline || !!lost));
  const phase = useSwapPhase(viewThread !== null);
  const canPageBack = !!thread && !!earlier.cursor(thread);
  handle.current = {
    sent(id, text, pictures, identity) {
      setSent((old) =>
        withSent(
          old,
          rowsRef.current,
          text,
          id,
          held.map((h) => h.id),
          pictures,
          identity as Parameters<typeof withSent>[6],
        ),
      );
      follow.pin(pictures.length ? undefined : text), expectReply(chatId); // pinned, as in Claude for iOS; a message with pictures (over its words) lands without the words' rise
    },
  };
  const scrollHandlers = {
    ...follow.props,
    ...earlier.listProps(thread, follow.props, { ...win, holds: follow.reserve === undefined, opening: follow.hold.holding }),
  };
  const chipShown = !running && !!changes && changes.files > 0;
  // one computation shared by the plain list's chip and the recycled list's overlaid one, so a test of either covers both
  const openReview = thread ? review : undefined;
  // everything under the rows: the plain list lays these out after them, the recycled one draws them as its footer
  const after = (
    <>
      {/* cache-first: the rows the chat last showed, while its computer is away */}
      {!!first?.warning && <Notice text={first.warning} />}
      {thread && !thread.items.length && !thread.history.length && !queued.length && !waiting.length && (
        <Text style={styles.muted}>No messages yet.</Text>
      )}
      <MacQueue
        picturesFor={picturesFor}
        runtime={runtime}
        chatId={chatId}
        session={thread?.session}
        running={running}
        retryBlocked={switchPending}
        canRetry={() => !pendingAgentSwitch(request, chatId)}
        hiddenIds={held.filter((h) => !unrecordedQueue([h], linked, rows).length).map((h) => h.id)}
        removed={(id) => setSent((old) => old.filter((s) => s.remoteId !== id))}
        draft={drafts.get}
        setDraft={drafts.set}
        fail={queueLine.fail}
        settle={queueLine.settle}
      />
      <QueuedMessages
        items={visibleQueue}
        queuedLine={via ? machineQueuedLine(via.direct, via.machineId) : undefined}
        picturesFor={picturesFor}
        {...queue}
        retryBlocked={switchPending}
        retry={(id) => {
          if (!pendingAgentSwitch(request, chatId)) queue.retry(id);
        }}
        cancel={(id) => {
          if (queue.cancel(id)) setSent((old) => old.filter((s) => s.id !== id));
        }}
        edit={(id, text) => {
          if (!queue.edit(id, text)) return false;
          setSent((old) =>
            withSent(
              old.filter((s) => s.id !== id),
              rowsRef.current,
              text,
              id,
              held.map((h) => h.id),
              picturesFor(id) ?? [],
              linked.find((send) => send.id === id)?.nativeId,
            ),
          );
          return true;
        }}
      />
      <ChatCards cards={cards} live={phase === 'live'} />
      {(turnRunning || list.activity > 0 || clock?.active || clock?.took != null || clock?.ended) && (
        // only the steady "Waiting for you" is announced; a running clock would be read out every second
        <View accessibilityLiveRegion={status === 'awaitingUser' ? 'polite' : 'none'}>
          <TurnLine
            clock={clock}
            quiet={quiet}
            tail={tail}
            since={since}
            // the saved rows may be old (a newer turn, one still running): only the Mac's own rows offer copy and retry
            copy={thread && turn.reply ? () => void copyText(turn.reply!) : undefined}
            retry={
              thread && turn.you && !switchPending
                ? () => {
                    if (!pendingAgentSwitch(request, chatId))
                      retryTurn({
                        runtime,
                        chatId,
                        text: turn.you!,
                        setSent,
                        rows: () => rowsRef.current,
                        held,
                        pin: follow.pin,
                        setError,
                      })();
                  }
                : undefined
            }
            state={!turnRunning ? 'done' : status === 'awaitingUser' ? 'waiting' : 'working'}
            folded={folded}
            toggle={toggle}
          />
        </View>
      )}
      {thread && !running && !!turn.reply && notify}
      {/* the recycled list draws its own: a marker here would say a place in the footer, not where the rows end in the content */}
      {!recycled && <View {...follow.endMarker} />}
    </>
  );
  return (
    <>
      <ChatTopStatus
        {...{ error, lost, offline, reconnecting, gone, retry: refresh }}
        unconfirmed={unconfirmed}
        loaded={loaded}
        displayed={!!viewThread}
        saved={saved.length > 0}
      />
      {find.shown && (
        <FindBar
          {...{ find, thread, earlier, canPageBack }}
          rows={shown}
          reveal={win.revealRow}
          scroller={follow.ref}
          // the handle is set once the recycled list mounts, in this same render's commit: by the time a person can ask to jump, it is there
          jumpTo={recycled ? (key) => jumps.current!.scrollToKey(key) : undefined}
          // the list may be gone first (the switch, the screen closing), and its jump with it
          dropJump={recycled ? () => jumps.current?.drop() : undefined}
        />
      )}
      <View style={{ flex: 1 }}>
        {/* over the list, not above it nor in it: the saved rows are bottom-pinned, and its going must not move them */}
        {savedLine.line}
        {recycled ? (
          <SelectionActions {...{ drafts, request, chatId, hostId }} controls={controls} usable={!gone && !!thread}>
            <RecycledTranscript
              blocks={win.shown}
              streamingKey={status === 'running' || status === 'inProgress' ? tailKey : null}
              phase={phase}
              request={request}
              chatId={chatId}
              found={find.mark}
              scroller={follow.ref}
              imageOwner={JSON.stringify([owner, viewThread?.epoch])}
              header={(canPageBack || win.hidden > 0) && <EarlierRow {...earlier.row(thread, win)} />}
              footer={after}
              scrollProps={{
                keyboardShouldPersistTaps: 'handled',
                keyboardDismissMode: 'on-drag',
                // half as often as the plain list: each report makes the recycled list render again (a simulator fling profile: about 22% less JS time per distance)
                scrollEventThrottle: 64,
                ...scrollHandlers,
              }}
              contentStyle={{ padding: 16, paddingTop: 16 + savedLine.room }}
              inset={bottomInset({ chip: chipInset(chipHeight, chipShown), room: undefined, content: 0, lift })}
              pinned={follow.pinArmed}
              room={follow.reserve}
              endMarker={follow.endMarker}
              following={() => !follow.away}
              handle={jumps}
              holdView={follow.holdView}
            />
          </SelectionActions>
        ) : (
          <ScrollView
            ref={follow.ref}
            contentContainerStyle={[
              styles.body,
              { padding: 16, paddingTop: 16 + savedLine.room, paddingBottom: 16 + lift, gap: 8, minHeight: follow.reserve },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            scrollEventThrottle={32}
            {...scrollHandlers}
            // a page joined above keeps the row being read where it is; the control above the rows (with its error) is the first child
            maintainVisibleContentPosition={follow.pinArmed ? undefined : { minIndexForVisible: 1 }}
          >
            {(canPageBack || win.hidden > 0) && <EarlierRow {...earlier.row(thread, win)} />}
            {/* only the reply that ends a working turn is still being written; one followed by steps, or by a question for you, is finished */}
            <SelectionActions {...{ drafts, request, chatId, hostId }} controls={controls} usable={!gone && !!thread}>
              <TranscriptBlocks
                blocks={win.shown}
                streamingKey={status === 'running' || status === 'inProgress' ? tailKey : null}
                phase={phase}
                request={request}
                chatId={chatId}
                found={find.mark}
                scroller={follow.ref}
                imageOwner={JSON.stringify([owner, viewThread?.epoch])}
              />
            </SelectionActions>
            {after}
          </ScrollView>
        )}
        {/* over the recycled list, not under it: its height never changes when the chip comes or goes, and the rows keep a bottom inset the chip's height; it sits above the floating composer's own lift */}
        {recycled && chipShown && changes && (
          <View pointerEvents="box-none" style={chipOverlay(lift)} onLayout={(event) => setChipHeight(event.nativeEvent.layout.height)}>
            <ChangesChip added={changes.added} removed={changes.removed} open={openReview} />
          </View>
        )}
        {/* the new screen's list also slides under the header softly */}
        {chatV2() && <EdgeFade />}
        <FollowOverlays scroller={follow.ref} away={follow.awayStore} ready={!!thread} jump={follow.jump} lift={lift} />
        {/* floats over the list's own bottom edge (plan R6/D13) instead of taking a row below it */}
        {floating}
      </View>
      {!recycled && chipShown && changes && <ChangesChip added={changes.added} removed={changes.removed} open={openReview} />}
    </>
  );
}
