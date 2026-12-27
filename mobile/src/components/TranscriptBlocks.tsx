// A chat's transcript as blocks: what was there when it opened shows at once, rows that arrive after fade in; folded runs of steps, replies, your messages and lone steps with their state, detail and screenshot.
import type { Block, KeyedRow } from '../presentation/toolRuns';
import { MessageBubble } from './MessageBubble';
import { ToolLine } from './ToolLine';
import { FailureNote, LimitNote } from './TurnNotes';
import { YOURS_ABOVE } from './YourBubble';
import { type ComponentRef, Fragment, memo, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '../theme';
import { radii } from '../ui/ds/tokens';
import { JumpRow, QuoteJumps, useQuoteRow } from './QuoteJumps';
import type { Owned } from '../remote/client';
import { readStepPicture } from '../remote/stepPicture';
import { useSentReport } from '../remote/sentPlace';
import { RiseIn } from './RiseIn';
import { ChatMark } from '../chat/ChatSurface';
import type { Marks } from '../chat/chatMarks';
import { SentBubble } from './SentBubble';
import { Enter, SkipFirstEntrance } from './Motion';
import { StepPictureProvider } from './StepPicture';
import { MessageImageProvider } from './MessageImages';
import { readMessageImage } from '../remote/messageImage';
import { usePerfRender } from '../perfLog';
import type { Page } from '../remote/useBlockWindow';
import { type PageView, useFar } from '../remote/pageView';
import { useScreenReader } from '../remote/useScreenReader';
import { sameBlock, sameRow } from '../presentation/sameBlock';

export { sameBlock };

/**
 * Whether earlier messages joined above the blocks in this render: the block that was first is still there, further down. Every block's
 * place then changes by the height of what joined, and the list moves its offset by the same to hold the row being read; a block that
 * glided to its new place meanwhile would carry the reader's text away, and the page would not hold (#4734). Read at the render that
 * commits the new blocks, and false again at the next.
 */
export function usePagedAbove(keys: readonly string[]): boolean {
  const firstSeen = useRef<string | null>(null);
  const first = keys[0] ?? null;
  const before = firstSeen.current;
  useEffect(() => {
    firstSeen.current = first;
  }, [first]);
  return before !== null && first !== before && keys.includes(before);
}

type RunOf = Extract<Block, { type: 'run' }>;

/** One row of the transcript. Memoized on what the row says and four flags, so a commit that changed other rows leaves it (and its entrance) alone, whether or not the row object is the one it had. */
export const RowBlock = memo(
  function RowBlock({
    row,
    fade,
    hold,
    still,
    reportsTop,
    streaming,
    glide,
    tint,
    mark,
  }: {
    row: KeyedRow;
    fade: boolean;
    hold: boolean;
    still: boolean;
    reportsTop: boolean;
    streaming: boolean;
    /** the row makes room with a glide (in the recycled list only the last rows do) */
    glide: boolean;
    /** behind the row Find is on */
    tint?: string;
    /** this row is message `mark` for the native surface's pin */
    mark?: string;
  }) {
    const sent = useSentReport();
    usePerfRender('Row');
    const yours = row.role === 'user' || row.role === 'liveUser';
    const said = yours || row.role === 'assistant' || row.role === 'preview';
    const quoteRef = useQuoteRow(said ? row.text : '', yours ? 'you' : 'agent');
    const bubble =
      row.role === 'limit' ? (
        <LimitNote resetsAt={row.resetsAt} />
      ) : row.role === 'failure' ? (
        <FailureNote text={row.text} />
      ) : (
        <MessageBubble
          id={row.key}
          role={row.role}
          text={row.text}
          pictures={row.pictures}
          quoted={row.quoted}
          images={row.images}
          messageId={row.messageId}
          streaming={streaming}
        />
      );
    return (
      // your own message is already on screen (the queued bubble) when the computer's copy of it lands: it takes its place without fading in again,
      // and unseen while the ghost still rises over it, as the queued bubble was (RiseIn: one bubble from the tap to the landing, #5760)
      <Enter
        fade={fade && !yours}
        hold={hold}
        leave={!still}
        glide={glide}
        style={
          yours || tint
            ? { ...(yours ? { marginTop: YOURS_ABOVE } : null), ...(tint ? { backgroundColor: tint, borderRadius: radii.control } : null) }
            : undefined
        }
        onLayout={reportsTop ? (event) => sent.say(event.nativeEvent.layout.y, true) : undefined}
        nativeRef={quoteRef}
      >
        {mark && <ChatMark id={mark} />}
        {yours ? <RiseIn>{bubble}</RiseIn> : bubble}
      </Enter>
    );
  },
  (a, b) =>
    a.fade === b.fade &&
    a.hold === b.hold &&
    a.still === b.still &&
    a.reportsTop === b.reportsTop &&
    a.streaming === b.streaming &&
    a.glide === b.glide &&
    a.tint === b.tint &&
    a.mark === b.mark &&
    sameRow(a.row, b.row),
);

/** A run of steps, memoized on its block (the same block object while its steps and running state are the same) and on when its running step began. */
export const RunBlock = memo(
  function RunBlock({
    block,
    since,
    fade,
    hold,
    still,
    glide,
  }: {
    block: RunOf;
    since: number | null;
    fade: boolean;
    hold: boolean;
    still: boolean;
    glide: boolean;
  }) {
    return (
      <Enter fade={fade} hold={hold} leave={!still} glide={glide}>
        <ToolLine steps={block.steps} running={block.running} since={since} />
      </Enter>
    );
  },
  (a, b) =>
    a.since === b.since &&
    a.fade === b.fade &&
    a.hold === b.hold &&
    a.still === b.still &&
    a.glide === b.glide &&
    sameBlock(a.block, b.block),
);

type BlockProps = {
  blocks: Block[];
  streamingKey: string | null;
  /** When the phone saw the end of the transcript last change: what the step that runs now counts from. */
  since?: number | null;
  phase?: 'saved' | 'arriving' | 'live';
  /** the way to the Mac the step pictures read their full capture through, for this chat */
  request: Owned;
  chatId: string;
  /** the row Find is on: it is tinted, and a marker before it says where it sits in the list */
  found?: { key: string; marker: RefObject<ComponentRef<typeof View> | null> };
  /** the list these blocks are in, for a quote's jump */
  scroller?: RefObject<unknown>;
  /** The native surface's marks: the record of your newest message carries one. `alone`: no other bubble of the newest send is drawn (the phone's own queue or the computer's). */
  marks?: Marks;
  alone?: boolean;
  imageOwner: string;
};

/**
 * `streamingKey` names the reply still being written: the one that ends a working turn, else none. `phase`: the blocks are the rows the chat
 * last showed ('saved'), the Mac's rows in the commit that replaces them ('arriving'), or the live transcript. Rows of the first two do not
 * animate (they are not new to the reader: nothing fades in, glides or fades out under a view the system keeps in place), and saved rows
 * never report where your newest message is (they would pin the list to a row that is not the computer's).
 * The returned function draws one block by its index.
 */
export function useBlockRenderer({
  blocks,
  streamingKey,
  since = null,
  phase = 'live',
  found,
  calm: quiet = false,
  above = [],
  marks,
  alone = false,
}: Pick<BlockProps, 'blocks' | 'streamingKey' | 'since' | 'phase' | 'found' | 'marks' | 'alone'> & {
  /** The keys of the pages mounted above these blocks: a page that joins there moves these blocks as rows joining above them do. */
  above?: readonly string[];
  /** The blocks are an older page of the list: none animates, glides, or says where your newest message is. */
  calm?: boolean;
}) {
  const theme = useTheme();
  // the computer's own row of your newest message: when it takes the place of the queued bubble it can sit elsewhere, and the pin follows it there
  const lastRecord = blocks.findLastIndex(
    (b) => b.type !== 'run' && !b.row.optimistic && (b.row.role === 'user' || b.row.role === 'liveUser'),
  );
  // while the queued bubble is still drawn, the newest record of yours is an older message: only the bubble says where the new one is
  const lastYours = blocks.some((b) => b.type !== 'run' && b.row.optimistic) ? -1 : lastRecord;
  // by the rows under the blocks: a run that took in steps of the page above changes its own key, and the row that was first is still there
  const stillPhase = quiet || phase !== 'live';
  const paged = usePagedAbove([...above, ...blocks.flatMap((b) => (b.type === 'run' ? b.steps.map((step) => step.key) : [b.row.key]))]);
  const normalRow = (row: KeyedRow, index: number) => {
    const still = stillPhase;
    const target = found?.key === row.key ? found : undefined;
    const bubble = (
      <RowBlock
        key={row.key}
        row={row}
        fade={!paged && !still}
        hold={paged || still}
        still={still}
        reportsTop={phase !== 'saved' && !quiet && index === lastYours}
        mark={marks && phase !== 'saved' && !quiet && index === lastRecord ? marks.record(row, alone && lastYours !== -1) : undefined}
        streaming={row.key === streamingKey}
        glide={!quiet}
        tint={target ? theme.accentSoft : undefined}
      />
    );
    const rendered =
      row.role === 'user' || row.role === 'liveUser' || row.role === 'assistant' ? <JumpRow id={row.key}>{bubble}</JumpRow> : bubble;
    return (
      <Fragment key={row.key}>
        {target && <View ref={target.marker} collapsable={false} style={{ marginBottom: -8 }} />}
        {rendered}
      </Fragment>
    );
  };
  return (block: Block, index: number) =>
    block.type === 'run' ? (
      <RunBlock
        key={`run:${block.key}`}
        block={block}
        since={block.running ? since : null}
        fade={!paged && !stillPhase}
        hold={paged || stillPhase}
        still={stillPhase}
        glide={!quiet}
      />
    ) : block.row.optimistic ? (
      <SentBubble
        key={block.row.key}
        id={block.row.key}
        text={block.row.text}
        pictures={block.row.pictures}
        mark={marks?.pending(block.row.key)}
      />
    ) : (
      normalRow(block.row, index)
    );
}

/** What every block of a chat's transcript is drawn inside: where step pictures and message images are read from, and the quote jumps. */
export function TranscriptProviders({
  blocks,
  request,
  chatId,
  scroller,
  imageOwner,
  held,
  mount,
  children,
}: Pick<BlockProps, 'blocks' | 'request' | 'chatId' | 'scroller' | 'imageOwner'> & {
  /** The plain list's whole transcript, and the way to mount the page a row is in (see QuoteJumps). */
  held?: () => readonly Block[];
  mount?: (key: string) => void;
  children: ReactNode;
}) {
  // stable while the chat and the Mac stay, so a streamed delta does not re-render every picture
  const loadPicture = useMemo(() => (callId: string) => readStepPicture(request, chatId, callId), [request, chatId]);
  const loadImage = useMemo(
    () => (itemId: string, index: number, side: number) => readMessageImage(request, chatId, itemId, index, side),
    [request, chatId],
  );
  return (
    <StepPictureProvider load={loadPicture} owner={imageOwner}>
      <MessageImageProvider load={loadImage} owner={imageOwner}>
        <QuoteJumps
          owner={JSON.stringify([imageOwner, request.pair, request.generation])}
          scroller={scroller}
          order={blocks.flatMap((b) => (b.type === 'run' ? [] : [b.row.key]))}
          held={held}
          mount={mount}
        >
          <SkipFirstEntrance>{children}</SkipFirstEntrance>
        </QuoteJumps>
      </MessageImageProvider>
    </StepPictureProvider>
  );
}

/**
 * `clip` false (VoiceOver is on) keeps every row attached and every page mounted: the reader cannot move to a row that is detached. `found`: the row Find is on, when this page has it.
 * Rows of a page never animate, report where a sent message is, or glide: a page is older than what a person is reading, and mounted again whenever the reader comes back.
 */
const TranscriptPage = memo(function TranscriptPage({
  page,
  phase,
  found,
  view,
  clip,
}: {
  page: Page;
  phase: 'saved' | 'arriving' | 'live';
  found?: BlockProps['found'];
  view?: PageView;
  clip: boolean;
}) {
  const place = useRef<{ top: number; size: number } | null>(null);
  const far = useFar(clip && !found ? view : undefined, () => place.current, page.key);
  // the first commit is a View with clipping off: a native View that was recycled keeps the last clipping flag it was given, and a flag unchanged is not applied, which would leave its rows attached
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(true), []);
  const render = useBlockRenderer({ blocks: page.blocks, streamingKey: null, phase, found, calm: true });
  return (
    <View
      removeClippedSubviews={clip && armed}
      // the page is a direct child of the list's content, so its own place is a place in the content
      onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout;
        place.current = { top: y, size: height };
      }}
      style={far && place.current ? { height: place.current.size } : { gap: 8 }}
    >
      {!far && page.blocks.map(render)}
    </View>
  );
});

type PagedProps = BlockProps & {
  /** The older pages of `blocks`, oldest first, and what follows them: the blocks that are direct children of the list (absent: all of them are). */
  pages?: Page[];
  tail?: Block[];
  /** Where the reader is: a page far from them is not drawn. */
  view?: PageView;
  /** Every block the phone holds (read when a quote is tapped, not a prop: rows joining above the pages leave the list as it was), and the way to mount the page of one: a quote of a row not mounted goes through them. */
  held?: () => readonly Block[];
  mount?: (key: string) => void;
};

/** The transcript's blocks: pages of older ones, then the tail as direct children (their layout is a place in the content, which the send's pin reads). */
export const TranscriptBlocks = memo(function TranscriptBlocks(props: PagedProps) {
  const { pages = [], tail = props.blocks, view, found } = props;
  const render = useBlockRenderer({
    ...props,
    blocks: tail,
    above: pages.map((page) => page.key),
  });
  // VoiceOver cannot move to a row that is detached or a page that is not drawn
  const clip = !useScreenReader();
  return (
    <TranscriptProviders {...props}>
      {pages.map((page) => (
        <TranscriptPage
          key={page.key}
          page={page}
          phase={props.phase ?? 'live'}
          found={found && page.blocks.some((b) => b.type === 'row' && b.row.key === found.key) ? found : undefined}
          view={view}
          clip={clip}
        />
      ))}
      {tail.map(render)}
    </TranscriptProviders>
  );
});
