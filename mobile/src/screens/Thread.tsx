// A followed chat, with its snapshot, live events, requests and retryable composer.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import type { MobileRuntime } from '../contracts';
import { useStyles } from '../components/ui';
import { ChatPlanSheet } from '../components/PlanSheet';
import { ChatComposer } from '../components/ChatComposer';
import { useThreadComposer } from '../components/useThreadComposer';
import { UpdateCard } from '../components/UpdateCard';
import type { DraftHandle } from '../presentation/drafts';
import { useChatHeader } from '../components/ChatHeader';
import { RunningTasks } from '../components/RunningTasks';
import { SheetHost } from '../components/SheetHost';
import { cardKey, type CardData } from '../components/RequestCard';
import { ThreadList, type ListHandle } from './ThreadList';
import { createThreadStore, useThreadMeta } from '../remote/threadStore';
import type { Data } from '../presentation/thread';
import { useCards } from '../remote/useCards';
import type { Media } from '../platform/media';
import { ChatAddMenu } from '../components/ChatAddMenu';
import type { Rect } from '../ui/ds/popoverPlace';
import { usePicking } from '../remote/usePicking';
import { useOwnedRequest } from '../remote/useOwnedRequest';
import { useChatControls } from '../remote/useChatControls';
import { useMovingSend } from '../remote/useMovingSend';
import { pendingAgentSwitch } from '../remote/controls';
import { useSurface } from '../remote/useSurface';
import { ChatModelSheets, type ModelSheetOpen } from '../components/ChatModelSheet';
import { unlessGone, useGoneChat } from '../remote/useGoneChat';
import { useChatFind } from '../remote/useChatFind';
import type { PagedChatCache } from '../remote/pageCache';
import { useAttachments } from '../remote/useAttachments';
import { useFollowedTranscript } from '../remote/useFollowedTranscript';
import { useEarlier } from '../remote/useEarlier';
import { useChangeCounts } from '../remote/useChangeCounts';
import { useKnownChat } from '../remote/useKnownChat';
import type { SettingsStart } from '../remote/useSettingsRoute';
import { OnFirstOpen } from '../components/OnFirstOpen';
import { useCatchUpWhenBack } from '../catchUp';
import { lineDropper } from '../presentation/queueLine';
import { messagePictures, messageReady } from '../presentation/messagePictures';
import { lostInFlight, type Unconfirmable } from '../remote/unconfirmed';
import { useUnconfirmed } from '../remote/useUnconfirmed';
import type { QueuedSend } from '../outbox';
import { kitQueued, macScreens } from '../remote/hostChat';
import { explain } from '../remote/client';
import { useHostRuntime } from '../remote/useHostRuntime';
import { useStopping } from '../remote/useStopping';
import { APPROVAL_OFFLINE_LINE } from '../macLink';
import type { FirstMessage } from '../presentation/sentMessages';
import { claimKeyboard } from '../chat/keyboardOwner';
import { nativeChatScroll } from '../chat/scrollPath';
export function Thread({
  runtime: base,
  chatId,
  back,
  drafts,
  media,
  review: reviewOffered,
  ownHarness,
  historyKey,
  rowCache,
  offline: macAway = false,
  terminal: terminalOffered,
  pinned,
  changed,
  archived,
  where,
  backLabel,
  queued: macQueued = [],
  notify,
  title,
  subtitle,
  hostId,
  first,
  askChanges = null,
  listed,
  ended,
  elsewhere = false,
}: {
  runtime: MobileRuntime;
  chatId: string;
  back: () => void;
  /** The chat's draft: its text lives outside this screen, so a key typed re-renders only the composer. */
  drafts: DraftHandle;
  /** Photos, camera and voice notes; absent where the app has none, and the controls are then hidden. */
  media?: Media;
  /** Opens the chat's changes; absent where review is not offered. */
  review?: () => void;
  /** The agent the chat list says the chat runs on, so a move to another agent that waits can be called off. */
  ownHarness?: string;
  /** Where the chat's rows are kept for its offline page (the account, computer and chat); absent keeps nothing. */
  historyKey?: string;
  /** The sealed copy of those rows on this phone, so a chat opened before paints from disk; absent keeps only the memory copy. */
  rowCache?: PagedChatCache | null;
  /** The computer is away and being waited for: the chat shows what it last showed, and what is sent waits for the computer. */
  offline?: boolean;
  /** Opens the read-only terminal; absent where the app has none. */
  terminal?: () => void;
  /** The chat is pinned in the list; `changed` reads the list again after a pin or rename. */
  pinned?: boolean;
  changed?: () => void;
  /** The chat was archived from its menu: leave it. */
  archived?: () => void;
  /** Opens a page of Settings (the computer's, a machine's). */
  where: (page: SettingsStart) => void;
  /** What Back is read as. */
  backLabel?: string;
  /** This chat's messages the computer has not accepted yet. */
  queued?: QueuedSend[];
  notify?: ReactNode; // a card for the end of a finished reply: the app asks about notifications there, once
  /** The chat's title and where it runs, for the navigation bar. */
  title?: string;
  subtitle?: string;
  /** The Host the chat runs on, when it is not the Mac itself. */
  hostId?: string;
  /** The message this chat was started with, shown from the first frame, and the line the computer added when it started (a warning). */
  first?: FirstMessage;
  /** Opened from the quick review's "Ask for changes" on the plan card of this key: that plan waits while the field asks what should change in it. */
  askChanges?: string | null;
  /** The chat's row in the computer's list, as text; absent while the list does not name it. */
  listed?: string;
  /** How that row says the chat's last turn ended, where it did not simply finish. */
  ended?: string;
  /** Another chat waits for the person: Back says so. */
  elsewhere?: boolean;
}) {
  const styles = useStyles();
  // which scroll owns this chat, decided once when the screen opens
  const [native] = useState(nativeChatScroll);
  // on the surface the chat's dock lifts the composer: the app frame stops padding by the keyboard while this chat is in front
  useEffect(() => (native ? claimKeyboard(chatId) : undefined), [native, chatId]);
  // a machine's chat while the Mac is away: read from and written to the machine itself (X4)
  const { runtime, offline } = useHostRuntime(base, hostId, macAway, chatId);
  const { review, terminal } = macScreens(base, hostId, chatId, { review: reviewOffered, terminal: terminalOffered });
  // a message waiting for (or refused by) the machine is in the phone's own outbox: it shows beside the Mac's queue, in the same words
  const via = runtime !== base && base.direct && hostId ? { direct: base.direct, machineId: hostId } : null;
  const queued = via ? [...macQueued, ...kitQueued(via.direct.chat, via.machineId, chatId)] : macQueued;
  const request = useOwnedRequest(runtime);
  const [modelSheet, setModelSheet] = useState<ModelSheetOpen>(null);
  const files = useAttachments(request, historyKey);
  const [store] = useState(() => createThreadStore());
  const list = useRef<ListHandle | null>(null);
  const earlier = useEarlier(request, chatId, rowCache?.pages ?? null, rowCache?.pages ? historyKey : null);
  const [error, setError] = useState<string | null>(null);
  // the messages shown are the ones this phone keeps: the header's line says it
  const [saved, setSaved] = useState(false);
  const resetCards = useRef<() => void>(() => undefined);
  const { transcriptOwner, link, followSent, lost, refresh, retry, onScreen } = useFollowedTranscript({
    store,
    base,
    runtime,
    chatId,
    offline,
    historyKey,
    rowCache,
    earlier,
    resetCards,
    setError,
  });
  // the facts of the thread this screen needs: a streamed word changes none of them, so it redraws the list and not this screen
  const meta = useThreadMeta(store, transcriptOwner, link, offline);
  const settings = useChatControls(request, chatId, followSent, meta.notes, meta.move, meta.running, meta.stands);
  const switchPending = !!settings.pendingAgent;
  const followMoving = useMovingSend(queued, offline, settings); // the pill says "moving" only while the message that carries the move is in flight
  // a stop or an answer that was in flight as the connection went: the Mac may have taken it; the notice goes when the chat shows what became of it
  const unconfirmed = useUnconfirmed(
    JSON.stringify([meta.status, Array.isArray(meta.cards) ? (meta.cards as CardData[]).map(cardKey) : []]),
  );
  // a control takes back the line it set, and only that one: another control's line stays (`lost`: the follow's own failure)
  const dropLine = lineDropper(setError);
  const recheck = () => (refresh(), setError(unlessGone));
  // a chat that is back: what it could not give while gone is read again
  const returned = () => (settings.reload(), listed ?? changed?.());
  const gone = useGoneChat({ chatId, message: lost ?? error, queued, listed, recheck, returned, loaded: meta.loaded });
  const [busy, setBusy] = useState(false);
  const cards = useCards(
    meta.cards as Parameters<typeof useCards>[0],
    // the cards are the last ones read: over a new connection they may be others by now, so nothing answers one before the chat was read again
    (params, handled) =>
      meta.loaded ? action('card.answer', params, 'answer', handled) : (setError(APPROVAL_OFFLINE_LINE), Promise.resolve(false)),
    askChanges,
  );
  resetCards.current = cards.reset;
  const picking = usePicking(media, files);
  // the + menu, which grows out of the composer's box: where that stands, in window points
  const [adding, setAdding] = useState<Rect | null>(null);
  const find = useChatFind(JSON.stringify([transcriptOwner, request.generation]));
  useCatchUpWhenBack(offline);
  const openModel = () => setModelSheet('model');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // messages sent from this page whose record the computer has not shown yet (the first one is the chat's start)
  async function action(method: string, params: Data, kind: Unconfirmable, handled?: (e: unknown) => boolean) {
    setBusy(true);
    setError(null);
    const lost = unconfirmed.begin();
    try {
      await runtime.request(method, { chatId, ...params });
    } catch (e: unknown) {
      if (mounted.current) {
        if (!handled?.(e)) {
          if (lostInFlight(e)) lost(kind);
          else setError(explain(e));
        }
        setBusy(false);
      }
      return false;
    }
    if (mounted.current) setBusy(false);
    return true;
  }
  /** Sends the draft with the skills the composer holds; false when nothing went. */
  function send(skills: string[]): boolean {
    // The Mac has not recorded the target yet. Leave the draft intact rather than sending it to the old agent.
    if (pendingAgentSwitch(request, chatId)) return false;
    const text = drafts.get();
    if (!messageReady(text, files.items)) return false; // files alone are a message
    const pictures = messagePictures(files.items);
    try {
      const id = runtime.send(chatId, text, files.ids, skills, undefined, pictures); // queued under one send id; a refusal can be sent again or cancelled
      list.current?.sent(id, text, pictures, runtime.messageIdentity?.('chat.send', chatId, id));
      followMoving(id); // a held move goes with this message: the pill says it is moving
      Keyboard.dismiss();
    } catch (e: unknown) {
      setError(explain(e));
      return false;
    }
    unconfirmed.clear();
    setError(null);
    drafts.clear(text);
    files.clear();
    cards.sent();
    return true;
  }
  const status = meta.status;
  const running = ['running', 'inProgress', 'awaitingUser'].includes(status as string);
  const stopping = useStopping(running, () => action('chat.stop', {}, 'stop'));
  const loaded = meta.loaded;
  const lines = useChangeCounts(runtime, request, chatId, !!review, loaded && !running);
  // what the header, pill and task line last showed for this chat: drawn in the first frame, replaced silently when the Mac answers
  const { last, learned } = useKnownChat(historyKey, rowCache, settings.controls, lines);
  // the menu's Changes entry (not the chip under the rows, which waits for its own count) says what the chat last had until the Mac counts
  const menuLines = lines === undefined && !running ? last?.changes : lines;
  const working = useSurface(request, chatId, status === 'running' || status === 'inProgress', meta.steps);
  // the header's sheets are drawn last, over the page body (drawn first they would sit under it)
  const header = useChatHeader({
    request,
    chatId,
    title,
    subtitle,
    working,
    back,
    backLabel,
    review,
    terminal,
    lines: menuLines,
    pinned,
    changed,
    archived,
    where,
    ...settings,
    hostId,
    find: find.open,
    last,
    learned,
    saved,
    elsewhere,
    gone,
    failed: setError,
  });
  const composer = useThreadComposer({
    send,
    cards,
    files,
    settings,
    picking,
    running,
    busy,
    switchPending,
    stopping,
    openModel,
    openPermission: header.permissions,
    openAdd: setAdding,
    lastPill: last?.pill,
  });
  return (
    <View style={styles.page}>
      <SheetHost>
        <ThreadList
          header={header.bar}
          saved={setSaved}
          {...{ store, link, runtime, request, chatId, offline, historyKey, rowCache, earlier, cards, find, gone, lost, error }}
          {...{
            retry,
            setError,
            queued,
            via,
            first,
            notify,
            review,
            openModel,
            ended,
            switchPending,
            drafts,
            lines,
            hostId,
            onScreen,
            native,
          }}
          owner={transcriptOwner}
          unconfirmed={unconfirmed.kind}
          controls={settings.controls ?? null}
          handle={list}
          dock={
            <>
              <RunningTasks
                {...{ request, chatId }}
                on={followSent && !offline}
                last={last?.tasks}
                learned={(tasks) => learned({ tasks })}
              />
              {/* always there, as in Claude for iOS: before the live load answers (cached rows, a slow Mac) or while offline, a message goes to the outbox and is sent in order; Stop and the model pill appear once the chat is followed */}
              <UpdateCard request={request} via={via} />
              {!gone && <ChatComposer {...{ drafts, request, chatId, media }} {...composer} />}
            </>
          }
        />
        {/* closed sheets are built when first opened, not with the screen */}
        {picking && (
          <OnFirstOpen open={!!adding}>
            <ChatAddMenu
              {...{ picking, request, drafts, where, controls: settings.controls, anchor: adding, full: files.full }}
              onClose={() => setAdding(null)}
              openModel={openModel}
              openPermission={header.permissions}
            />
          </OnFirstOpen>
        )}
        {header.sheets}
        <OnFirstOpen open={modelSheet !== null}>
          <ChatModelSheets
            request={request}
            chatId={chatId}
            controls={settings.controls}
            reload={settings.reload}
            ownHarness={ownHarness}
            failed={setError}
            clear={dropLine}
            sheet={modelSheet}
            setSheet={setModelSheet}
          />
        </OnFirstOpen>
        <ChatPlanSheet cards={cards} held={!meta.loaded} />
      </SheetHost>
    </View>
  );
}
