// The part of a followed chat that draws its rows: it reads the thread from the store, so a streamed delta redraws this list and the live row, not the chat screen around it.
import {
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Text } from 'react-native';
import type { MobileRuntime } from '../contracts';
import { useStyles } from '../components/ui';
import { EarlierRow } from '../components/EarlierRow';
import { SelectionActions } from '../sideChat';
import type { DraftHandle } from '../presentation/drafts';
import { TranscriptBlocks } from '../components/TranscriptBlocks';
import { type Stopped, TurnEnd } from '../components/TurnEnd';
import { ChatCards } from '../components/ChatCards';
import { savedCount } from '../presentation/heldRows';
import { heldOf } from '../presentation/macQueue';
import { type Fix, turnFailure } from '../presentation/turnFailure';
import { thinkingWords } from '../presentation/workingLine';
import { displayRows, keyedRows } from '../presentation/thread';
import { expectReply } from '../presentation/liveWatchDevice';
import { pendingAgentSwitch } from '../remote/controls';
import type { Owned } from '../remote/client';
import { useTurnClock } from '../remote/useTurnClock';
import { ChatTopStatus } from '../components/ChatTopStatus';
import { LIST_GAP } from '../components/PageHeader';
import { FindBar } from '../components/FindBar';
import type { useChatFind } from '../remote/useChatFind';
import type { PagedChatCache } from '../remote/pageCache';
import type { useEarlier } from '../remote/useEarlier';
import type { useCards } from '../remote/useCards';
import { useBlockWindow } from '../remote/useBlockWindow';
import { useRunway } from '../remote/useRunway';
import { backfill } from '../remote/useEarlier';
import { useRearmOnSwap } from '../remote/useOpenHold';
import { useShownRows } from '../remote/useShownRows';
import { useSwapPhase } from '../remote/useSwapPhase';
import { ChatFrame, ChatList, useHolds } from '../chat/ChatFrame';
import { createMarks } from '../chat/chatMarks';
import { EndMarker, useChatScroll } from '../chat/useChatScroll';
import type { Report } from '../chat/useSurfaceScroll';
import { useSentPin } from '../chat/useSentPin';
import { unrecorded, useStartedChat } from '../chat/useStartedChat';
import { useQuiet } from '../remote/useQuiet';
import { QueuedMessages, queueCalls } from '../components/QueuedMessages';
import { MacQueue } from '../components/MacQueue';
import { useQueueLine } from '../presentation/queueLine';
import { retryTurn } from '../presentation/retryTurn';
import { usePendingMessages, usePreviewedRows } from '../presentation/useSentMessages';
import { Notice } from '../components/Notice';
import { machineQueuedLine } from '../remote/hostChat';
import { initialSent, withSent, unrecordedQueue, type Sent, type FirstMessage } from '../presentation/sentMessages';
import { copyText } from '../platform/clipboard';
import { usePerfRender } from '../perfLog';
import { useTranslation } from '../ui/i18n';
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
  unconfirmed,
  retry: again,
  setError,
  queued,
  via,
  first,
  notify,
  review,
  openModel,
  ended,
  switchPending,
  controls,
  drafts,
  lines,
  hostId,
  onScreen,
  handle,
  header,
  saved: savedNow,
  dock,
  native,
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
  unconfirmed: Parameters<typeof ChatTopStatus>[0]['unconfirmed'];
  /** Reads the chat again, for the person who asked. */
  retry: () => void;
  setError: Dispatch<SetStateAction<string | null>>;
  queued: QueuedSend[];
  via: { direct: Parameters<typeof machineQueuedLine>[0]; machineId: string } | null;
  first?: FirstMessage;
  notify?: ReactNode;
  review?: () => void;
  /** Opens the sheet that switches the agent or the model. */
  openModel: () => void;
  /** How the computer's list says the chat's last turn ended, where it did not simply finish. */
  ended?: string;
  switchPending: boolean;
  controls: ChatControls | null;
  drafts: DraftHandle;
  lines: SavedChanges | null | undefined;
  hostId?: string;
  onScreen: MutableRefObject<number>;
  handle: MutableRefObject<ListHandle | null>;
  /** The chat's header: the Find bar takes its place while it is open. */
  header: ReactNode;
  /** Told whether the messages shown are the ones this phone keeps, not read from the computer now. */
  saved: (shown: boolean) => void;
  /** The running line, the update card and the docked composer: they ride the keyboard on the surface. */
  dock: ReactNode;
  /** The native surface owns this chat's scroll (decided when the screen opened). */
  native: boolean;
}) {
  usePerfRender('ThreadList');
  const styles = useStyles();
  const { t } = useTranslation();
  const { thread, viewThread } = useThreadView(store, owner, link, offline);
  const [sent, setSent] = useState<Sent[]>(() => initialSent(unrecorded(first), queued));
  const scroll = useChatScroll(native, chatId, cards.waiting, earlier.release);
  const holds = useHolds(scroll);
  // which row is which message for the surface's pin (the surface path only draws them)
  const marks = useRef(createMarks()).current;
  // a chat opened: nothing paged back from another one (a read again resets it with the new snapshot, which covers what was paged)
  useEffect(() => {
    void owner;
    earlier.reset();
  }, [owner, earlier.reset]);
  // an older row is keyed by its identity, the key it has in the snapshot too, so a page joined above (with a message that repeats one shown) leaves the keys of the rows below as they were and a row that moves from the snapshot to the rows above is not mounted again
  const all = useMemo(
    () => (viewThread ? [...earlier.rows.map(earlier.item), ...keyedRows(displayRows(viewThread))] : []),
    [viewThread, earlier.rows, earlier.item],
  );
  const rows = usePreviewedRows(owner, all, sent, queued);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // your message stays as a bubble until the computer's record of it is among the rows
  const { held, linked, visibleQueue, picturesFor } = usePendingMessages(setSent, sent, thread, rows, queued);
  if (native) marks.update(linked, rows, queued);
  const queueLine = useQueueLine(held, setError);
  const queue = queueCalls(runtime);
  const status = thread?.session.turnStatus;
  const running = ['running', 'inProgress', 'awaitingUser'].includes(status as string);
  const place = useSentPin(scroll, running, linked, rows, held, queued);
  const paged = earlier.rows.length > 0;
  const beginsHere = useStartedChat({
    first,
    rows: all,
    paged,
    queued,
    stand: native ? (id, nativeId) => place(id, marks.sent(id, nativeId)) : undefined,
  });
  const quiet = useQuiet(thread);
  const loaded = thread !== null;
  const tailKey = all.at(-1)?.key ?? '';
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
  const { saved, shown, drawn, changes, turn, waiting, blocks, turnRunning } = shownRows;
  const last = drawn.at(-1);
  const { tail, since, failed } = useTurnClock({
    loaded,
    status: status as string | undefined,
    running,
    rows: drawn,
    tailKey: last?.key ?? '',
    // a turn that failed before the chat was opened: the computer's live feed still says so
    ended: thread?.liveTurnStatus === 'failed' ? 'failed' : ended,
  });
  rowsRef.current = shown;
  // before the new row is drawn, so the line and the row never show together
  const lastKey = last?.key;
  const { passed } = cards;
  useLayoutEffect(() => {
    if (lastKey) passed();
  }, [lastKey, passed]);
  const win = useBlockWindow(blocks, chatId, !viewThread, !offline, holds);
  // saved rows only (counting a live row asked for one more row at every read again, and the net then read again every 4 s for ever), and only those mounted: the rows held above them are data
  onScreen.current = viewThread ? Math.max(0, earlier.rows.length + savedCount(viewThread) - win.heldRows) : 0;
  // older rows are asked for when fewer than `backfill.ahead` are held above the mounted ones
  const needMore = win.heldRows < backfill.ahead;
  useEffect(() => earlier.fill(thread, needMore), [earlier.fill, thread, needMore]);
  useRearmOnSwap(scroll.hold, win.swaps);
  const fromPhone = !thread && !!rowCache?.pages && shown.length > 0 && (offline || !!lost);
  useEffect(() => savedNow(fromPhone), [savedNow, fromPhone]);
  const phase = useSwapPhase(viewThread !== null);
  const canPageBack = !!thread && !beginsHere && !!earlier.cursor(thread);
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
          // the pending copy keeps the identity only for a send with pictures (its record is matched by it); the pin's id has it for every send
          (pictures.length ? identity : undefined) as Parameters<typeof withSent>[6],
        ),
      );
      // pinned, as in Claude for iOS (under a running reply: once it is sent); a message with pictures (over its words) lands without the words' rise
      place(id, marks.sent(id, identity), pictures.length ? undefined : text);
      expectReply(chatId);
    },
  };
  // a page of held rows mounts ahead of the reader, one at a time and when they are at rest
  const runway = useRunway({
    chatId,
    hidden: win.ready,
    allowed: holds,
    grow: (done) =>
      earlier.whenRest(() => {
        win.reveal();
        done();
      }, done),
  });
  // read when a quote is tapped, so that rows joining above the pages do not draw the transcript again
  const heldRef = useRef(blocks);
  heldRef.current = blocks;
  const heldBlocks = useCallback(() => heldRef.current, []);
  // a quote's row is mounted, and its page drawn even when it is far from the reader
  const mountRow = useCallback(
    (key: string) => {
      const page = win.pageOf(key);
      if (page) runway.view.pin(page);
      else win.revealRow(key);
    },
    [win.pageOf, win.revealRow, runway.view],
  );
  const own = earlier.listProps(thread, scroll.props as never, { ...win, holds, opening: scroll.hold.holding });
  const scrollHandlers = {
    ...scroll.props,
    ...own,
    onScroll: (raw: Report & Parameters<typeof own.onScroll>[0]) => {
      // the surface's list is taller than what is seen: the page logic reads the visible part
      const event = scroll.read(raw);
      own.onScroll(event);
      runway.onScroll(event);
    },
  };
  // the messages the computer holds, and those of them another bubble here already shows
  const macHolds = heldOf(thread?.session);
  const hiddenIds = held.filter((h) => !unrecordedQueue([h], linked, rows).length).map((h) => h.id);
  // a message waits under the turn: what is said and offered for the turn would read as said of the message
  const queuedUnder = visibleQueue.length > 0 || macHolds.some((h) => !hiddenIds.includes(h.id));
  const retry =
    // without what it quoted or its pictures it would be another message
    thread && turn.you && !turn.cut && !switchPending
      ? () => {
          if (!pendingAgentSwitch(request, chatId))
            retryTurn({
              runtime,
              chatId,
              text: turn.asSent ?? turn.you!,
              words: turn.you!,
              setSent,
              rows: () => rowsRef.current,
              held,
              pin: (id) => place(id, marks.sent(id, runtime.messageIdentity?.('chat.send', chatId, id))),
              setError,
            })();
        }
      : undefined;
  const fixOf = (fix: Fix): Stopped['fix'] => {
    if (fix === 'retry') return retry ? { label: t('transcript.retry'), press: retry } : null;
    return fix && thread ? { label: t(fix === 'agent' ? 'transcript.switchAgent' : 'transcript.switchModel'), press: openModel } : null;
  };
  // where no Retry can send it whole, a stopped turn says what to do instead
  const wayOn = (fix: Fix) => ({ fix: fixOf(fix), hint: fix === 'retry' && turn.cut ? t('transcript.sendItAgain') : null });
  // the limit and the error of a machine's turn have a row that says them; a turn that failed on the computer has none
  const stopped: Stopped | null =
    last?.role === 'limit'
      ? wayOn('agent')
      : last?.role === 'failure'
        ? wayOn(turnFailure(last.text).fix)
        : failed && {
            title: t('transcript.stopped', { agent: controls?.harness?.label ?? t('transcript.theAgent') }),
            reason: failed === 'lost' ? t('transcript.closedMeanwhile') : null,
            ...wayOn('retry'),
          };
  // everything under the rows
  const after = (
    <>
      {/* cache-first: the rows the chat last showed, while its computer is away */}
      {!!first?.warning && <Notice text={first.warning} />}
      {thread && !thread.items.length && !thread.history.length && !queued.length && !waiting.length && !macHolds.length && (
        <Text style={styles.muted}>{t('transcript.empty')}</Text>
      )}
      <MacQueue
        picturesFor={picturesFor}
        markOf={native ? marks.queued : undefined}
        runtime={runtime}
        chatId={chatId}
        session={thread?.session}
        running={running}
        retryBlocked={switchPending}
        canRetry={() => !pendingAgentSwitch(request, chatId)}
        hiddenIds={hiddenIds}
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
        markOf={native ? marks.outbox : undefined}
        // the one being changed goes to the top, clear of the header and the keyboard: with several waiting it could stand behind either
        onEdit={(item, again) => (!again || scroll.holdsPin()) && scroll.pinRow?.(marks.outbox(item))}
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
      <ChatCards cards={cards} chatId={chatId} held={!loaded} />
      {(shown.length > 0 || turnRunning) &&
        // a card on screen already says it is waiting for the person: no second "Waiting for you" under it, nor the end of its turn while nothing is known of that
        !(cards.waiting && (!loaded || (turnRunning && status === 'awaitingUser'))) && (
          <TurnEnd
            state={
              turnRunning
                ? status === 'awaitingUser'
                  ? 'waiting'
                  : queuedUnder
                    ? 'idle'
                    : 'working'
                : queuedUnder || waiting.length
                  ? 'idle'
                  : 'done'
            }
            quiet={quiet}
            tail={tail}
            grown={`${last?.key}:${last?.text.length}`}
            words={thinkingWords(thread?.items)}
            since={since}
            stopped={stopped}
            // the reply that is on screen, whether or not the computer has answered yet
            copy={turn.reply ? () => copyText(turn.reply!) : undefined}
            retry={retry}
            changes={!running && changes && changes.files > 0 ? changes : null}
            review={thread ? review : undefined}
          />
        )}
      {thread && !running && !!turn.reply && notify}
      <EndMarker scroll={scroll} />
    </>
  );
  return (
    <ChatFrame
      scroll={scroll}
      chat={chatId}
      streaming={running}
      ready={!!thread}
      findOpen={find.shown}
      header={
        find.shown ? (
          <FindBar {...{ find, thread, earlier, canPageBack }} rows={shown} reveal={win.revealRow} scroller={scroll.scroller as never} />
        ) : (
          header
        )
      }
      top={
        <ChatTopStatus
          {...{ error, lost, offline, gone, retry: again }}
          unconfirmed={unconfirmed}
          loaded={loaded}
          displayed={!!viewThread}
          saved={saved.length > 0}
        />
      }
      // the new screen's list also slides under the header softly
      list={
        <ChatList
          scroll={scroll}
          contentContainerStyle={[styles.body, { padding: 16, paddingTop: native ? LIST_GAP : 16, gap: 8 }, scroll.contentStyle]}
          {...scrollHandlers}
        >
          {(canPageBack || win.hidden > 0) && <EarlierRow {...earlier.row(thread, win)} />}
          {/* only the reply that ends a working turn is still being written; one followed by steps, or by a question for you, is finished */}
          <SelectionActions {...{ drafts, request, chatId, hostId }} controls={controls} usable={!gone && !!thread}>
            <TranscriptBlocks
              blocks={win.shown}
              pages={win.pages}
              tail={win.tail}
              view={runway.view}
              held={heldBlocks}
              mount={mountRow}
              streamingKey={status === 'running' || status === 'inProgress' ? tailKey : null}
              since={since}
              phase={phase}
              request={request}
              chatId={chatId}
              found={find.mark}
              scroller={scroll.scroller as never}
              marks={native ? marks : undefined}
              alone={!visibleQueue.length && !held.length}
              imageOwner={JSON.stringify([owner, viewThread?.epoch])}
            />
          </SelectionActions>
          {after}
        </ChatList>
      }
      dock={dock}
    />
  );
}
