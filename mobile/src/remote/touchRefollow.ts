// Whether a scroll report may put a reader back at the end: only a touch (a finger down, a drag, the glide it left) brings the view back to being followed; the list moving by itself (rows recycled, content measured, a row above grown) never does.

/** Whether a touch is on the list or its glide has not ended. */
export type Evidence = { touched: boolean };

export const NO_EVIDENCE: Evidence = { touched: false };

/** What a scroll reader hears: a finger down or a drag begun is touch; a drag that lifts with no speed, or a glide that ends, settles it. */
export type Heard = 'touchStart' | 'dragBegin' | 'settled';

export function hear(evidence: Evidence, event: Heard): Evidence {
  const touched = event !== 'settled';
  return evidence.touched === touched ? evidence : { touched };
}

/** Whether a drag that lifts leaves a glide (speed over a point per ms): the touch then lasts until the glide ends. */
export const glides = (velocity: number | undefined): boolean => Math.abs(velocity ?? 0) > 0.05;

/** The scroll report's own words: whether it puts the view at the end of its content (a point of slack). */
export function atEndOf(event: {
  nativeEvent?: { contentOffset?: { y?: number }; contentSize?: { height?: number }; layoutMeasurement?: { height?: number } };
}): boolean {
  const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent ?? {};
  if (contentOffset?.y === undefined || contentSize?.height === undefined || layoutMeasurement?.height === undefined) return false;
  return contentOffset.y + layoutMeasurement.height >= contentSize.height - 1;
}

/**
 * Whether a report is passed on to the follow hook. A reader who is following gets every report (it moves them along); one who left the end gets
 * a report that puts the view back at the end only with touch evidence, so the list moving itself cannot re-follow; reports that are not at the end always pass.
 */
export function passReport({ following, atEnd, evidence }: { following: boolean; atEnd: boolean; evidence: Evidence }): boolean {
  if (following || !atEnd) return true;
  return evidence.touched;
}

type Ended = { nativeEvent?: { velocity?: { y?: number } } } | undefined;
export type Handlers = {
  onTouchStart?: (event: unknown) => void;
  onTouchEnd?: (event: unknown) => void;
  onTouchCancel?: (event: unknown) => void;
  onScrollBeginDrag?: (event: unknown) => void;
  onScrollEndDrag?: (event: Ended) => void;
  onMomentumScrollEnd?: (event: unknown) => void;
  onScroll?: (event: Parameters<typeof atEndOf>[0]) => void;
};

/**
 * The scroll handlers of a list with the gate on them: the list's own are called as they were, except a scroll report that would put a reader
 * who left the end back at it without a touch behind it, which they never hear. `inner` is read at each event (the handlers change as the chat
 * draws); `following` says whether the reader is at the end and followed.
 *
 * A momentum end is passed once for a drag and its glide: the native list also ends a momentum for a scroll that was asked of it (the follow hook's
 * own scroll to the end, the list's autoscroll or jump), and hearing that as the reader letting go asks for the end again, which ends a momentum
 * again, without stopping (#6332). One that comes under a drag (a glide or an animation the finger interrupted) is passed and spends nothing; a lift
 * with no speed or a tap that no glide waits on leaves nothing to hear, so a bounce's end after a still release past the end is not heard (the lift
 * itself already was). A lift with a speed too small to glide may leave one momentum end of the chat's own to be heard, once.
 */
export function createScrollGate(inner: () => Handlers, following: () => boolean): Required<Handlers> {
  let evidence = NO_EVIDENCE;
  // `owed`: a momentum end of the reader's is still to come; `dragging`: between a drag's begin and its lift; `gliding`: a lift with speed whose end has not come
  let owed = false;
  let dragging = false;
  let gliding = false;
  const tapped = () => {
    if (!dragging && !gliding) owed = false;
  };
  const heard = (event: Heard) => void (evidence = hear(evidence, event));
  return {
    onTouchStart: (e) => ((owed = true), heard('touchStart'), inner().onTouchStart?.(e)),
    onTouchEnd: (e) => (tapped(), inner().onTouchEnd?.(e)),
    onTouchCancel: (e) => (tapped(), inner().onTouchCancel?.(e)),
    onScrollBeginDrag: (e) => ((owed = true), (dragging = true), (gliding = false), heard('dragBegin'), inner().onScrollBeginDrag?.(e)),
    onScrollEndDrag: (e) => {
      if (!glides(e?.nativeEvent?.velocity?.y)) heard('settled');
      dragging = false;
      // a lift with no speed leaves no glide to end
      gliding = !!e?.nativeEvent?.velocity?.y;
      if (!gliding) owed = false;
      inner().onScrollEndDrag?.(e);
    },
    onMomentumScrollEnd: (e) => {
      // an end under a drag is not that drag's
      if (!dragging) {
        heard('settled');
        gliding = false;
        if (!owed) return;
        owed = false;
      }
      inner().onMomentumScrollEnd?.(e);
    },
    onScroll: (e) => {
      if (passReport({ following: following(), atEnd: atEndOf(e), evidence })) inner().onScroll?.(e);
    },
  };
}
