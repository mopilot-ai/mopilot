// A stand-in for FlashList: it draws every row (a test has no screen to recycle for), keeps the list's imperative calls and last props where a test can read them.
import React, { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { ScrollView } from 'react-native';

type Calls = {
  scrollToIndex: object[];
  /** The jumps asked for, each pending until a test settles it (the library resolves one after its last scroll and a delay). */
  jumps: { resolve: () => void; reject: (error: Error) => void; fallBack: () => void }[];
  scrollToOffset: object[];
  scrollToEnd: object[];
  props: Record<string, any> | null;
  /** The list's own scroll to the end, as 2.3.2 makes it: armed while a threshold is given, and left armed when the threshold is taken away. */
  autoscroll?: () => void;
  /** The scroll node as the list was given it. */
  scrollView?: () => any;
};
const g = globalThis as { __flashList?: Calls };
/** What the last list was asked to do, and given. */
export const flashCalls = (): Calls =>
  (g.__flashList ??= { scrollToIndex: [], jumps: [], scrollToOffset: [], scrollToEnd: [], props: null });
export const resetFlashCalls = () => void (g.__flashList = undefined);
/** The geometry a test says the list has: where the first row starts, how tall a row is, what else the rows hold (a reply that grew) and what the rows above gained or lost. */
export type Model = { first: number; row: number; extra: number; above?: number };
const model = () => (globalThis as { __flashModel?: Model }).__flashModel;

const node = (part: any) => (typeof part === 'function' ? React.createElement(part) : part);

export const FlashList = forwardRef(function FlashList(props: any, ref) {
  const calls = flashCalls();
  calls.props = props;
  const {
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListFooterComponent,
    ItemSeparatorComponent,
    renderScrollComponent,
    onCommitLayoutEffect,
    ...rest
  } = props;
  // made once, as the library’s is: it stays attached while the list commits
  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (to: object) => {
        flashCalls().scrollToIndex.push(to);
        // `fallBack`: the rows shrank under the jump (2.3.2, useRecyclerViewController): it starts its own scroll to the end, which moves the node later, and resolves at once
        return new Promise<void>((resolve, reject) => {
          const fallBack = () => {
            setTimeout(() => {
              flashCalls().scrollView?.().scrollTo({ y: 99_999, animated: true });
              setTimeout(() => flashCalls().scrollView?.().scrollToEnd({ animated: true }), 0);
            }, 300);
            resolve();
          };
          flashCalls().jumps.push({ resolve, reject, fallBack });
        });
      },
      scrollToOffset: (to: object) => void flashCalls().scrollToOffset.push(to),
      scrollToEnd: (to: object) => void flashCalls().scrollToEnd.push(to),
      getNativeScrollRef: () => null,
      getFirstItemOffset: () => model()?.first ?? 0,
      getLayout: (index: number) => {
        const m = model();
        return m && { x: 0, y: index * m.row + (m.above ?? 0), width: 390, height: m.row };
      },
      getChildContainerDimensions: () => {
        const m = model();
        return { width: 390, height: m ? (flashCalls().props?.data.length ?? 0) * m.row + m.extra + (m.above ?? 0) : 0 };
      },
    }),
    [],
  );
  useLayoutEffect(() => onCommitLayoutEffect?.());
  const scroll = useRef<any>(null);
  const armed = useRef(false);
  if (props.maintainVisibleContentPosition?.autoscrollToBottomThreshold >= 0) armed.current = true;
  calls.scrollView = () => scroll.current;
  calls.autoscroll = () => {
    if (armed.current) scroll.current?.scrollToEnd({ animated: true });
  };
  const Scroll = renderScrollComponent ?? ScrollView;
  return (
    <Scroll {...rest} ref={scroll}>
      {node(ListHeaderComponent)}
      {(data ?? []).map((item: unknown, index: number) => (
        <React.Fragment key={keyExtractor ? keyExtractor(item, index) : index}>
          {index > 0 && ItemSeparatorComponent ? React.createElement(ItemSeparatorComponent) : null}
          {renderItem({ item, index })}
        </React.Fragment>
      ))}
      {node(ListFooterComponent)}
    </Scroll>
  );
});
