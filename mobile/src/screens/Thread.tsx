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
import { cardKey, type CardData } from '../components/RequestCard';
import { ThreadList, type ListHandle } from './ThreadList';
import { createThreadStore, useThreadMeta } from '../remote/threadStore';
import type { Data } from '../presentation/thread';
import { useCards } from '../remote/useCards';
import type { Media } from '../platform/media';
import { ChatAddSheet } from '../components/ChatAddSheet';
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
import type { FirstMessage } from '../presentation/sentMessages';
import { chatV2 } from '../ui/chatFlag';
import { v2Id } from '../ui/flag';
import { pillInset } from '../ui/composer/pill';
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
  /** Opens where the chat runs. */
  where?: () => void;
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
}) {
  const styles = useStyles();
  // a machine's chat while the Mac is away: read from and written to the machine itself (X4)
  const { runtime, offline } = useHostRuntime(base, hostId, macAway, chatId);
  const { review, terminal } = macScreens(base, hostId, chatId, { review: reviewOffered, terminal: terminalOffered });
  // a message waiting for (or refused by) the machine is in the phone's own outbox: it shows beside the Mac's queue, in the same words
  const via = runtime !== base && base.direct && hostId ? { direct: base.direct, machineId: hostId } : null;
  const queued = via ? [...macQueued, ...kitQueued(via.direct.chat, via.machineId, chatId)] : macQueued;
  const request = useOwnedRequest(runtime);
  const [modelSheet, setModelSheet] = useState<ModelSheetOpen>(null);
  // v2's composer floats as a pill over the list (plan R6/D13) instead of docking in its own row; classic never measures it, so this stays 0
  const [pillHeight, setPillHeight] = useState(0);
  const files = useAttachments(request, historyKey);
  const [store] = useState(() => createThreadStore());
  const list = useRef<ListHandle | null>(null);
  const earlier = useEarlier(request, chatId, rowCache?.pages ?? null, rowCache?.pages ? historyKey : null);
  const [error, setError] = useState<string | null>(null);
  const resetCards = useRef<() => void>(() => undefined);
  const { transcriptOwner, link, followSent, lost, reconnecting, refresh, onScreen } = useFollowedTranscript({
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
  const settings = useChatControls(request, chatId, followSent, meta.notes, meta.move, meta.running);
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
  // the pill's own gap only while it is actually mounted below: a chat gone leaves no composer there to measure, so the lift drops with it rather than holding the last height it reported
  const pillLift = chatV2() && !gone ? pillInset(pillHeight) : 0;
  const [busy, setBusy] = useState(false);
  const cards = useCards(
    meta.cards as Parameters<typeof useCards>[0],
    (params, handled) => action('card.answer', params, 'answer', handled),
    askChanges,
  );
  resetCards.current = cards.reset;
  // a recording or transcript in the voice note keeps the attachment menu open
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const find = useChatFind(JSON.stringify([transcriptOwner, request.generation]));
  useCatchUpWhenBack(offline);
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
      list.current?.sent(id, text, pictures, pictures.length ? runtime.messageIdentity?.('chat.send', chatId, id) : undefined);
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
  const composer = useThreadComposer({
    send,
    cards,
    files,
    settings,
    media,
    running,
    busy,
    switchPending,
    stopping,
    voiceBusy,
    setVoiceBusy,
    setModelSheet,
    setAdding,
  });
  const loaded = meta.loaded;
  const lines = useChangeCounts(runtime, request, chatId, !!review, loaded && !running);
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
    lines,
    pinned,
    changed,
    archived,
    where,
    ...settings,
    hostId,
    find: find.open,
  });
  return (
    // `testID` is the iOS accessibility identifier: a device test tells the new chat screen from the classic one by it
    <View testID={chatV2() ? v2Id('thread') : undefined} style={styles.page}>
      {header.bar}
      <ThreadList
        {...{ store, link, runtime, request, chatId, offline, historyKey, rowCache, earlier, cards, find, gone, lost, error, reconnecting }}
        {...{ refresh, setError, queued, via, first, notify, review, switchPending, drafts, lines, hostId, onScreen }}
        owner={transcriptOwner}
        unconfirmed={unconfirmed.kind}
        controls={settings.controls ?? null}
        handle={list}
        lift={pillLift}
        floating={
          chatV2() && !gone ? (
            <ChatComposer {...{ drafts, request, chatId, media }} {...composer} floating onHeight={setPillHeight} />
          ) : null
        }
      />
      <RunningTasks {...{ request, chatId }} on={followSent && !offline} />
      {/* always there, as in Claude for iOS: before the live load answers (cached rows, a slow Mac) or while offline, a message goes to the outbox and is sent in order; Stop and the model pill appear once the chat is followed */}
      <UpdateCard request={request} via={via} />
      {!gone && !chatV2() && <ChatComposer {...{ drafts, request, chatId, media }} {...composer} />}
      <ChatAddSheet
        {...{ media, files, request, drafts, where, controls: settings.controls, open: adding }}
        onClose={() => setAdding(false)}
        openPermission={() => setModelSheet('model')}
      />
      {header.sheets}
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
      <ChatPlanSheet cards={cards} />
    </View>
  );
}
