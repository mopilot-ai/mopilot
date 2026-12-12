// The chat's transcript drawn by a recycled list (FlashList, behind the About switch): only the rows on screen are mounted, the rows above the view are held in place natively when something joins them, and the same follow hook drives the scroll node it renders.
import {
  type ComponentRef,
  forwardRef,
  type MutableRefObject,
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { ScrollView, type ScrollViewProps, View, type ViewStyle } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import type { Block } from '../presentation/toolRuns';
import { blockKey } from '../remote/useBlockWindow';
import type { Owned } from '../remote/client';
import { TranscriptProviders, useBlockRenderer } from './TranscriptBlocks';
import { createScrollGate, type Handlers } from '../remote/touchRefollow';
import { type SentList, SentPlaceContext } from '../remote/sentPlace';
import { reportSentTop } from '../sendOrigin';
import { FIND_LEAD, useRecycledJump } from './recycledJump';
import type { ViewHold } from '../remote/useViewHold';

/** How far under the top of the list a row a jump goes to rests. */
export const JUMP_REST = 16;

/** What the screen asks of the list by a row's place (Find, a quote): the list scrolls to it though it is not mounted. */
export type RecycledHandle = {
  /** Goes to the block that holds the row `key`; false when no block does. */
  scrollToKey(key: string, animated?: boolean): boolean;
  /** Find has no row to go to any more: its jump is dropped. */
  drop(): void;
};

/** What holds the list's own scrolling back: `held`, its scroll to the end (a send, a jump); `swallow`, any scroll of a jump that lost the view. */
type Holds = { held: () => boolean; swallow: () => boolean };

/** How a block is told apart for recycling: a cell is reused by a block of its own kind, so a long reply does not take the shape of a one-line step. */
export function itemType(block: Block): string {
  if (block.type === 'run') return 'run';
  if (block.row.optimistic) return 'sent';
  return block.row.role === 'user' || block.row.role === 'liveUser' ? 'you' : block.row.role === 'assistant' ? 'agent' : 'other';
}

/**
 * The scroll node as the list itself sees it: its own scroll to the end does nothing while a send or a jump is held, and nothing it asks for an overtaken jump moves the view. The list leaves that scroll armed when its
 * threshold is taken away (2.3.2, useBoundDetection: `checkBounds` returns early), so it would still run once, to the end of the room, not of the reply.
 */
function listView(node: object, holds: Holds): unknown {
  return new Proxy(node, {
    get(target, name) {
      const value = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      if (name !== 'scrollToEnd' && name !== 'scrollTo') return value.bind(target);
      return (to: unknown) => (holds.swallow() || (name === 'scrollToEnd' && holds.held()) ? undefined : value.call(target, to));
    },
  });
}

/** The scroll node FlashList draws: the one the follow hook scrolls (and the keyboard lift scrolls on the UI thread), so both get the list's real ScrollView; only the list's own handle on it is held back. */
function scrollerFor(target: Ref<unknown> | undefined, holds: Holds) {
  const views = new WeakMap<object, unknown>();
  const own = (node: object | null) => {
    if (!node) return node;
    let view = views.get(node);
    if (!view) views.set(node, (view = listView(node, holds)));
    return view;
  };
  const give = (to: Ref<unknown> | undefined, node: unknown) => {
    if (typeof to === 'function') to(node);
    else if (to) (to as MutableRefObject<unknown>).current = node;
  };
  return forwardRef<ComponentRef<typeof ScrollView>, ScrollViewProps>(function TranscriptScroll(props, ref) {
    return (
      <ScrollView
        {...props}
        ref={(node) => {
          give(ref as Ref<unknown>, own(node));
          give(target, node);
        }}
      />
    );
  });
}

/** The 8 points between rows that the plain list gets from its content's gap (a recycled cell cannot have a gap). */
const Gap = () => <View style={{ paddingTop: 8 }} />;

export function RecycledTranscript({
  blocks,
  streamingKey,
  phase,
  request,
  chatId,
  found,
  scroller,
  imageOwner,
  header,
  footer,
  scrollProps,
  contentStyle,
  inset,
  pinned,
  room,
  endMarker,
  following,
  handle,
  holdView,
}: {
  blocks: Block[];
  streamingKey: string | null;
  phase?: 'saved' | 'arriving' | 'live';
  request: Owned;
  chatId: string;
  found?: { key: string; marker: RefObject<ComponentRef<typeof View> | null> };
  /** The follow hook's ref: the list's own ScrollView is given to it. */
  scroller: MutableRefObject<ComponentRef<typeof ScrollView> | null>;
  imageOwner: string;
  /** Above the first row (the control that loads earlier messages) and below the last (queued sends, cards, the turn line, the end marker). */
  header: ReactNode;
  footer: ReactNode;
  /** The follow hook's and the paging gesture's handlers for the scroll node. */
  scrollProps: ScrollViewProps;
  contentStyle: ViewStyle;
  /** The room under the last row for what is drawn over the list (see `overlayInset`). */
  inset: number;
  /** A send's pin is live: the rows around the message do not move it. */
  pinned: boolean;
  /** The room kept under a sent message (the content's minimum height), as in the plain list. */
  room?: number;
  /** The follow hook's end marker, drawn as the footer's last view and told its place in the content. */
  endMarker?: { style: ViewStyle; onLayout: (event: { nativeEvent: { layout: { y: number } } }) => void };
  /** Whether the reader is at the end and followed. */
  following: () => boolean;
  handle: MutableRefObject<RecycledHandle | null>;
  /** The follow hook lends the view to a jump. */
  holdView: (taken: () => void) => ViewHold;
}) {
  const list = useRef<FlashListRef<Block> | null>(null);
  // a send's room (or its pin, before the room): the list keeps its hands off the view
  const held = pinned || room !== undefined;
  const holding = useRef(held);
  holding.current = held;
  // once a send has been held the rows start at the top for good: turned back on later, the list would make its first scroll then (to the top of the last row) in a chat that had no rows when it opened
  const heldIn = useRef<string | null>(null);
  if (held) heldIn.current = chatId;
  const render = useBlockRenderer({ blocks, streamingKey, phase, found, recycled: true });
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  // a report that puts the view back at the end is the follow hook's to hear only when a touch is behind it
  const latest = useRef({ scrollProps, following });
  latest.current = { scrollProps, following };
  const gate = useMemo(
    () =>
      createScrollGate(
        () => latest.current.scrollProps as unknown as Handlers,
        () => latest.current.following(),
      ),
    [],
  );
  // a layout inside a cell or the footer is relative to it: the list says where that one (`where`: a block's key, or null for the footer) starts in the content
  const startOf = useCallback((where: string | null): number | null => {
    const at = list.current;
    if (!at) return null;
    if (where === null) return at.getFirstItemOffset() + at.getChildContainerDimensions().height;
    const index = blocksRef.current.findIndex((b) => blockKey(b) === where);
    const layout = index < 0 ? undefined : at.getLayout(index);
    return layout ? at.getFirstItemOffset() + layout.y : null;
  }, []);
  const identity = JSON.stringify([chatId, imageOwner, request.pair, request.generation]);
  const { jumper, heard } = useRecycledJump({ list, blocks, found, scroller, startOf, holdView, identity });
  const Scroll = useMemo(
    () => scrollerFor(scroller, { held: () => holding.current || jumper.holding(), swallow: jumper.swallow }),
    [scroller, jumper],
  );
  // a quote names its block by place: the block is kept by its key, as the list may change before its jump starts
  const goTo = useCallback(
    (index: number) => {
      jumper.go({ kind: 'quote', key: blockKey(blocksRef.current[index]), lead: JUMP_REST, animated: true });
    },
    [jumper],
  );
  useImperativeHandle(
    handle,
    () => ({
      scrollToKey: (key, animated = true) => jumper.go({ kind: 'find', key, lead: FIND_LEAD, animated }),
      drop: () => jumper.drop('find'),
    }),
    [jumper],
  );
  const props: ScrollViewProps = {
    ...scrollProps,
    ...gate,
    onScroll: (event) => {
      heard(event);
      gate.onScroll(event);
    },
  };
  // the last bubble heard: a bubble is not laid out again when rows above it move, so the list tells its place again after its own commits
  const said = useRef<{ token: object; where: string | null; y: number; refine?: boolean; told: number | null } | null>(null);
  const tellSent = () => {
    const last = said.current;
    if (!last) return;
    const start = startOf(last.where);
    if (start === null || start + last.y === last.told) return;
    last.told = start + last.y;
    reportSentTop(last.told, last.refine);
  };
  const places = useRef(new Map<string | null, SentList>());
  const placeIn = (where: string | null): SentList => {
    let place = places.current.get(where);
    if (!place) {
      place = {
        say: (token, y, refine) => {
          said.current = { token, where, y, refine, told: null };
          tellSent();
        },
        drop: (token) => {
          if (said.current?.token === token) said.current = null;
        },
      };
      places.current.set(where, place);
    }
    return place;
  };
  // the rows end where the marker sits; rows that grow move the footer without laying the marker out again, so it is looked at after every commit of the list too
  const marker = useRef<{ y: number | null; told: number | null }>({ y: null, told: null });
  const tellEnd = () => {
    const { y, told } = marker.current;
    const start = y === null ? null : startOf(null);
    if (start === null) return;
    const at = start + y!;
    if (at === told) return;
    marker.current.told = at;
    endMarker?.onLayout({ nativeEvent: { layout: { y: at } } });
  };
  return (
    <TranscriptProviders {...{ blocks, request, chatId, scroller, imageOwner }} jump={goTo}>
      <FlashList
        ref={list}
        data={blocks}
        keyExtractor={blockKey}
        getItemType={itemType}
        renderItem={({ item, index }) => (
          <SentPlaceContext.Provider value={placeIn(blockKey(item))}>{render(item, index)}</SentPlaceContext.Provider>
        )}
        renderScrollComponent={Scroll}
        ItemSeparatorComponent={Gap}
        ListHeaderComponent={<View style={{ paddingBottom: 8 }}>{header}</View>}
        ListFooterComponent={
          <SentPlaceContext.Provider value={placeIn(null)}>
            <View style={{ gap: 8, paddingTop: 8 }}>
              {footer}
              {endMarker && (
                <View
                  style={endMarker.style}
                  onLayout={(event) => {
                    marker.current.y = event.nativeEvent.layout.y;
                    tellEnd();
                  }}
                />
              )}
            </View>
          </SentPlaceContext.Provider>
        }
        onCommitLayoutEffect={() => {
          tellSent();
          tellEnd();
        }}
        contentContainerStyle={{
          ...contentStyle,
          paddingBottom: Math.max(Number(contentStyle.paddingBottom ?? 0), inset),
          minHeight: room,
        }}
        // a page joined above keeps the row being read where it is, and a reader at the end is carried along as the reply grows; a send's pin turns both off until it ends
        // and while a send's room is there the list does not scroll to the content's end by itself, which is the room's end, not the reply's
        maintainVisibleContentPosition={{
          disabled: pinned,
          autoscrollToBottomThreshold: held ? undefined : 0.1,
          startRenderingFromBottom: heldIn.current !== chatId,
        }}
        {...props}
      />
    </TranscriptProviders>
  );
}
