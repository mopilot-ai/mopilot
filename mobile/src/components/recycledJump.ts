// The one owner of jumps in the recycled list (Find, a quote): one library jump in flight at a time, only the newest target kept, the view held from the follow hook until it settles, and one landing that decides where the row rests.
import { type ComponentRef, type RefObject, useEffect, useRef, useState } from 'react';
import type { ScrollView, View } from 'react-native';
import type { FlashListRef } from '@shopify/flash-list';
import { blockIndexOf } from '../presentation/blockIndex';
import type { Block } from '../presentation/toolRuns';
import { blockKey } from '../remote/useBlockWindow';
import type { ViewHold } from '../remote/useViewHold';

/** Room left above the row a Find match is scrolled to, in either list. */
export const FIND_LEAD = 96;
/** The longest a jump holds the view: the library resolves in well under a second, and one that never does (or a measurement that never answers) must not keep the chat still. */
export const JUMP_LIMIT = 2000;
/** How long the library is given for the scroll to the end it makes by itself after resolving (a jump of its own, then a timer). */
export const STRAY_LIMIT = 1000;

export type JumpTarget = {
  kind: 'find' | 'quote';
  /** Find: a row's key. A quote: its block's key. */
  key: string;
  /** How far under the top of the view it rests. */
  lead: number;
  animated: boolean;
};

export type JumpList = {
  /** Where the target is in the list now; -1 when it is gone. */
  index(target: JumpTarget): number;
  /** How many places the list has now. */
  length(): number;
  /** The library's own jump, which resolves once it has made its last scroll. */
  scroll(index: number, target: JumpTarget): Promise<unknown>;
  /** Where in the content the view should rest for the target; null when it cannot be told. */
  place(target: JumpTarget, index: number, done: (y: number | null) => void): void;
  holdView(taken: () => void): ViewHold;
  /** The list drew the rows of a place the view never went to: the view is made to say where it is. */
  resync(): void;
};

type Call = {
  target: JumpTarget;
  /** The place it was asked for. */
  index: number;
  /** Someone else has the view: nothing the library still asks of the scroll node for it is passed on. */
  overtaken: boolean;
  /** A scroll of the library's was not passed on, and the view has not reported since. */
  swallowed: boolean;
  /** Set while the library, having resolved, still scrolls for it on its own. */
  stray?: ReturnType<typeof setTimeout>;
};

export function createJumper(list: () => JumpList) {
  // what is still wanted, what is being placed and what the library is still doing are told apart: the view is never held longer than a limit, but a library jump stays the library's until it says it is done
  let call: Call | null = null;
  let want: JumpTarget | null = null;
  let landing: { target: JumpTarget } | null = null;
  let view: ViewHold | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const limit = (then: () => void) => {
    stop();
    timer = setTimeout(then, JUMP_LIMIT);
  };
  /** Nothing is wanted any more and the view is not held. */
  const idle = () => {
    stop();
    want = landing = null;
  };
  const end = () => {
    idle();
    view?.release();
    view = null;
  };
  /** Nothing lands; a library jump still going is waited for, unless someone else is to have the view. */
  const cancel = (overtaken: boolean) => {
    want = null;
    if (overtaken && call) call.overtaken = true;
    if (landing || !call) end();
  };
  const taken = () => {
    view = null;
    idle();
    if (call) call.overtaken = true;
  };
  const land = (target: JumpTarget) => {
    want = null;
    const index = list().index(target);
    if (index < 0) return end();
    const own = { target };
    landing = own;
    limit(end);
    list().place(target, index, (y) => {
      if (landing !== own) return;
      if (y === null) return end();
      idle();
      view?.land(y, target.animated);
      view = null;
    });
  };
  /** The limit on a library jump: it moves nothing from here on, and what is wanted is placed without it (a second one would overlap it). */
  const expire = () => {
    if (call) call.overtaken = true;
    if (want) land(want);
    else end();
  };
  const run = (target: JumpTarget) => {
    const index = list().index(target);
    if (index < 0) return end();
    const own: Call = { target, index, overtaken: false, swallowed: false };
    call = own;
    limit(expire);
    const done = () => returned(own);
    list().scroll(index, target).then(done, done);
  };
  const returned = (own: Call) => {
    if (call !== own) return;
    // rows went away under it: the library resolves at once and then scrolls to the end by itself (2.3.2, useRecyclerViewController), so it is not done yet
    if (!own.stray && own.index >= list().length()) {
      own.overtaken = true;
      own.stray = setTimeout(() => returned(own), STRAY_LIMIT);
      if (want === own.target) land(want);
      return;
    }
    call = null;
    // a jump that follows tells the view and the list where they are; with none, a swallowed scroll has to be made up for
    if (own.swallowed && !(want && list().index(want) >= 0)) list().resync();
    if (want === own.target) land(want);
    else if (want) run(want);
    else if (!landing) end();
  };
  return {
    /** The newest target wins. False when the list does not hold it (an older jump then does not land either). */
    go(target: JumpTarget): boolean {
      if (list().index(target) < 0) {
        cancel(true);
        return false;
      }
      view ??= list().holdView(taken);
      // a limit on the landing of an older target does not count for this one; a library jump's limit does, so that targets that keep coming cannot hold the view past it
      if (landing) stop();
      landing = null;
      want = target;
      if (!call) run(target);
      else {
        call.overtaken = true;
        timer ??= setTimeout(expire, JUMP_LIMIT);
      }
      return true;
    },
    /** The jump of this kind is not wanted any more (Find closed, or has no match). */
    drop(kind: JumpTarget['kind']) {
      if ((want ?? landing?.target)?.kind === kind) cancel(false);
    },
    /** Another chat or owner: its jump moves nothing from here on. */
    leave() {
      cancel(true);
      end();
    },
    /** The list is gone, with whatever the library still had to do. */
    dispose() {
      clearTimeout(call?.stray);
      call = null;
      end();
    },
    /** A jump holds the view. */
    holding: () => view !== null,
    /** The library asks the scroll node to move: true when that is for a jump that lost the view, and is not to be passed on. */
    swallow() {
      if (!call?.overtaken) return false;
      call.swallowed = true;
      return true;
    },
    /** The view reported where it is: the list knows. */
    reported() {
      if (call) call.swallowed = false;
    },
  };
}
export type Jumper = ReturnType<typeof createJumper>;

/** The jumper of one recycled list: it reads the list as it is at each step, and drops its jump with the chat, the owner and the list. */
export function useRecycledJump(o: {
  list: RefObject<FlashListRef<Block> | null>;
  blocks: readonly Block[];
  /** The row Find is on, with the marker before it. */
  found?: { key: string; marker: RefObject<ComponentRef<typeof View> | null> };
  scroller: RefObject<ComponentRef<typeof ScrollView> | null>;
  /** Where a block starts in the content, by the list's own layout. */
  startOf: (where: string) => number | null;
  holdView: (taken: () => void) => ViewHold;
  /** The chat and who it is read from. */
  identity: string;
}) {
  const latest = useRef(o);
  latest.current = o;
  // where the view last said it was. Kept when the chat or the owner changes: the view is the same one (it comes and goes only with this hook)
  const at = useRef<number | null>(null);
  const [jumper] = useState(() => {
    const now = () => latest.current;
    return createJumper(() => ({
      index: ({ kind, key }) =>
        kind === 'find' ? blockIndexOf(now().blocks, key) : now().blocks.findIndex((block) => blockKey(block) === key),
      length: () => now().blocks.length,
      // `async`, so a list that is gone rejects like a jump that fails
      scroll: async (index, { animated, lead }) =>
        now().list.current!.scrollToIndex({ index, animated, viewPosition: 0, viewOffset: -lead }),
      place({ kind, key, lead }, index, done) {
        const { found, scroller, startOf, blocks } = now();
        const fromList = () => {
          const top = startOf(blockKey(blocks[index]));
          done(top === null ? null : top - lead);
        };
        const marker = kind === 'find' && found?.key === key ? found.marker.current : null;
        const inner = (scroller.current as { getInnerViewRef?: () => unknown } | null)?.getInnerViewRef?.();
        // a row that is not mounted (or cannot be measured) is placed by the list's layout
        if (marker && inner) marker.measureLayout(inner as never, (_x: number, y: number) => done(y - lead), fromList);
        else fromList();
      },
      holdView: (taken) => now().holdView(taken),
      resync() {
        // a move too small to see: the view reports its place, and the list draws the rows that are there
        const y = at.current;
        if (y !== null) now().scroller.current?.scrollTo({ y: y > 0 ? y - 0.5 : y + 0.5, animated: false });
      },
    }));
  });
  useEffect(() => {
    void o.identity;
    return () => jumper.leave();
  }, [jumper, o.identity]);
  useEffect(() => () => jumper.dispose(), [jumper]);
  return {
    jumper,
    /** A scroll report of the list. */
    heard(event: { nativeEvent?: { contentOffset?: { y?: number } } }) {
      at.current = event.nativeEvent?.contentOffset?.y ?? at.current;
      jumper.reported();
    },
  };
}
