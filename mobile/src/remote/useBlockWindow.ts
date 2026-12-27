// What of a chat's transcript is mounted: its newest blocks (the tail, up to a screen and a half by estimated height) and, above them, pages of older blocks the reader's runway asked for; the rest is data.
import { useCallback, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import type { Block } from '../presentation/toolRuns';
import { perf } from '../perfLog';
import { FOLLOW_ROWS } from '../presentation/follow';
import { blocksWithin } from '../presentation/rowHeights';
import { sameBlock } from '../presentation/sameBlock';

/** The tail a chat opens with is this many screens of estimated height, and never fewer than {@link FIRST_LEAST} blocks. */
export const FIRST_SCREENS = 1.3;
export const FIRST_LEAST = 3;
/** One page of older blocks is about this many screens of estimated height. */
export const PAGE_SCREENS = 0.75;

/** A run of older blocks mounted together: one child of the list. Its key is the key its first block had when it was mounted, and stays while that block is renamed. */
export type Page = { key: string; blocks: Block[] };

/** Where a page starts: `id` is its key; `leaf` is a row or step the first block holds, which names the block however a run that takes steps in changes the block's own key. */
type Start = { id: string; leaf: string };

/** The row or step a block starts with. */
const leafOf = (block: Block) => (block.type === 'run' ? block.steps[0].key : block.row.key);
const startOf = (block: Block): Start => ({
  id: blockKey(block),
  leaf: leafOf(block),
});
/** Every row or step of the blocks, by the index of the block it is in. */
const leavesOf = (blocks: readonly Block[]) => {
  const at = new Map<string, number>();
  blocks.forEach((block, index) => {
    if (block.type === 'run') for (const step of block.steps) at.set(step.key, index);
    else at.set(block.row.key, index);
  });
  return at;
};
/**
 * The block a page starts at. A page named by a step that a run took in starts at the run; one whose first row is gone starts at the next row it had before
 * that is still there (`previous`), so what the reader sees stays mounted and in place.
 */
export function pageAt(leaves: Map<string, number>, previous: readonly Block[], leaf: string): number {
  const at = leaves.get(leaf);
  if (at !== undefined) return at;
  const was = previous.findIndex((block) =>
    block.type === 'run' ? block.steps.some((step) => step.key === leaf) : block.row.key === leaf,
  );
  for (const block of was < 0 ? [] : previous.slice(was + 1)) {
    const found = leaves.get(leafOf(block));
    if (found !== undefined) return found;
  }
  return -1;
}

/** The key a block is known by in the list. */
export const blockKey = (block: Block) => (block.type === 'run' ? `run:${block.key}` : block.row.key);

/**
 * The block an anchor names. A run of steps is known by its first step, so steps that join it from above (a page of older messages) change the
 * run's key: the anchor then names a step inside the run, and the run is still the block the window starts at.
 */
export const blockAt = (blocks: readonly Block[], anchor: string) =>
  blocks.findIndex(
    (block) =>
      blockKey(block) === anchor ||
      (block.type === 'run' && anchor.startsWith('run:') && block.steps.some((step) => `run:${step.key}` === anchor)),
  );

/**
 * Where the block known by `key` is now. A send on its way is known by the phone's own id; the computer's record of it has a key of its own and the same words, and is the newest
 * row of yours that has them and was not in the list before (you may have said the same earlier). Without this the message that opened a chat left the list when its record came together with a long answer.
 */
function placeOf(blocks: readonly Block[], key: string, previous: readonly Block[]): number {
  const at = blockAt(blocks, key);
  if (at >= 0) return at;
  const was = previous.find((block) => blockKey(block) === key);
  if (was?.type !== 'row' || !was.row.optimistic) return -1;
  const words = was.row.text.trim();
  const had = new Set(previous.map(blockKey));
  return blocks.findLastIndex(
    (block) =>
      block.type === 'row' &&
      !had.has(block.row.key) &&
      (block.row.role === 'user' || block.row.role === 'liveUser') &&
      [block.row.text, block.row.asSent].some((text) => text?.trim() === words),
  );
}

/** The block the tail starts at, by key, or the block it starts `behind` while none has come after that one. */
export type Anchor = string | { behind: string } | null;

/** The tail that starts behind block `at`. */
const behind = (blocks: readonly Block[], at: number): { from: number; anchor: Anchor } => ({
  from: at + 1,
  anchor: at + 1 < blocks.length ? blockKey(blocks[at + 1]) : { behind: blockKey(blocks[at]) },
});

/**
 * Where the tail starts. Its first block is remembered by key, so it grows with the chat at its end and nothing falls off its top while a reply streams; when that block is gone (rows
 * replaced by a new read) it starts at the next one it had. With none of its own left it starts behind the newest block the pages above it still have (`paged`: how many of the
 * `previous` blocks stood above the first page): a block taken from a page into the tail would be mounted anew, and everything in sight would go blank and fade in. Only a
 * window with nothing left of what it showed starts again from the end. A chat shorter than its tail has no anchor and shows all it has; when it outgrows the tail its first block
 * stays the first (in a new chat that is the message just sent, pinned at the top of the screen), and rows that join above it fill the tail.
 */
export function windowStart(
  blocks: readonly Block[],
  anchor: Anchor,
  size: number,
  previous: readonly Block[] = [],
  paged = previous.length,
): { from: number; anchor: Anchor } {
  const fresh = Math.max(0, blocks.length - size);
  const newest = { from: fresh, anchor: fresh > 0 ? blockKey(blocks[fresh]) : null };
  if (anchor === null) {
    if (!fresh || !previous.length) return newest;
    const all = windowStart(blocks, blockKey(previous[0]), size, previous);
    return all.from < fresh ? all : newest;
  }
  const at = placeOf(blocks, typeof anchor === 'string' ? anchor : anchor.behind, previous);
  if (at >= 0) return typeof anchor === 'string' ? { from: at, anchor: blockKey(blocks[at]) } : behind(blocks, at);
  // the first block shown is gone (a turn folded into a run, a row replaced): the window starts at the next block that was there before, so what is above the reader
  // stays mounted and in place (#5686)
  const before = previous.map(blockKey);
  const was = before.indexOf(typeof anchor === 'string' ? anchor : anchor.behind);
  if (was < 0) return newest;
  const held = new Map(blocks.map((block, index) => [blockKey(block), index] as const));
  for (const key of before.slice(was + 1)) {
    const index = held.get(key);
    if (index !== undefined) return { from: index, anchor: key };
  }
  for (const key of before.slice(paged, was).reverse()) {
    const index = held.get(key);
    if (index !== undefined) return behind(blocks, index);
  }
  return newest;
}

/**
 * The saved blocks a chat that is still waiting for the Mac may mount: the newest rows the Mac's first answer will hold (FOLLOW_ROWS). A run of steps at the tail is kept whole, so they can overshoot FOLLOW_ROWS by the steps of that run. Drawing the whole saved page and
 * then the Mac's shorter snapshot shrank the content under the view (17833 to 9008 points on a 300-row chat), and the native view's own deceleration took the list off the end (#6044).
 */
export function firstPaint(blocks: readonly Block[]): Block[] {
  const kept = blocks.filter((b) => b.type === 'run' || !b.row.optimistic);
  let rows = 0;
  let at = kept.length;
  while (at > 0 && rows < FOLLOW_ROWS) rows += kept[--at].type === 'run' ? (kept[at] as Extract<Block, { type: 'run' }>).steps.length : 1;
  return kept.slice(at);
}

/** Whether two lists hold blocks that show the same: the older list is then kept, so what is drawn from it is not drawn again. */
const sameBlocks = (a: readonly Block[], b: readonly Block[]) => a.length === b.length && a.every((block, i) => sameBlock(block, b[i]));

/** How many rows a stretch of blocks holds (a run counts its steps). */
const rowsIn = (blocks: readonly Block[], end: number) => {
  let rows = 0;
  for (let i = 0; i < end; i++) {
    const block = blocks[i];
    rows += block.type === 'run' ? block.steps.length : 1;
  }
  return rows;
};

type Mounted = { shown: Block[]; pages: Page[]; tail: Block[] };

/**
 * `reset` changes when another chat is opened: the window starts again at its end. `hold`: the blocks are the rows the chat last showed, drawn
 * before the Mac answers. When the Mac's rows replace them the window starts at the first saved row they still have (a row the Mac no
 * longer has, a re-keyed one or a send that was waiting is walked past), so no row a reader may be looking at falls out of the list; only when
 * none is there does it start at the newest. `trim`: the Mac is awake and answers in a moment, so nothing above the rows its answer will hold is mounted before it (see {@link firstPaint}); asleep, any saved row may be.
 * Either way a chat opens with its tail alone: drawing all the rows of the first answer read and laid out some fifteen screens of long replies before the page could move.
 * It holds once per chat: a chat that has shown the Mac's rows is never drawn from its saved ones again.
 *
 * `joins` is false while a sent message is pinned at the top: nothing may join above it (see useRunway's `allowed`).
 *
 * A page is named by the key its first block had when it was mounted and found again by a row or step in that block, so rows that join above, fold or change do not move a block from one page to another or remount the page; what is returned is the
 * same array while the mounted blocks show the same, so rows that joined above the pages cost the list no drawing.
 */
export function useBlockWindow(blocks: Block[], reset: string, hold = false, trim = false, joins = true) {
  const { width, height } = useWindowDimensions();
  // the tail's first block
  const anchor = useRef<Anchor>(null);
  // where each page above the tail starts, oldest first
  const starts = useRef<Start[]>([]);
  // the chat was drawn from saved rows, and there were some
  const saved = useRef(false);
  const live = useRef(false);
  // the chat was drawn while the Mac was away: it is not cut down when the Mac wakes (the rows shown stay)
  const whole = useRef(false);
  // how many times saved rows have been replaced by the Mac's: the screen re-arms the opening hold at each (#6044)
  const swaps = useRef(0);
  // the blocks the window was last worked out from (kept as they are: their keys are read only when the first block shown is gone): where a window whose first block is gone starts instead
  const before = useRef<readonly Block[]>([]);
  const seen = useRef(reset);
  const mounted = useRef<Mounted>({ shown: [], pages: [], tail: [] });
  const [, setRevealed] = useState(0);
  if (seen.current !== reset) {
    seen.current = reset;
    anchor.current = null;
    starts.current = [];
    saved.current = false;
    live.current = false;
    whole.current = false;
    swaps.current = 0;
    before.current = [];
    mounted.current = { shown: [], pages: [], tail: [] };
  }
  const holding = hold && !live.current;
  if (holding && !trim) whole.current = true;
  const cut = holding && trim && !whole.current;
  const answered = !holding && saved.current;
  // the first block that may be mounted now
  const floor = cut ? Math.max(0, blocks.indexOf(firstPaint(blocks)[0])) : 0;
  if (holding) {
    // a send still waiting for the computer is not one of the rows the Mac will have
    saved.current = blocks.some((b) => b.type === 'run' || !b.row.optimistic);
  } else {
    if (answered) swaps.current += 1;
    saved.current = false;
    live.current = true;
  }
  // the computer's first answer to a chat that opened awake and was short when it was kept: what it grew by meanwhile was never on this screen, so the window starts at its newest rows, as in any chat that opens
  const grew = answered && !whole.current && anchor.current === null;
  const size = Math.min(blocks.length - floor, blocksWithin(blocks, height * FIRST_SCREENS, width, FIRST_LEAST));
  const start = windowStart(blocks, anchor.current, size, grew ? [] : before.current, before.current.length - mounted.current.shown.length);
  anchor.current = start.anchor;
  const previous = before.current;
  before.current = blocks;
  const tailFrom = start.from;
  // the pages above the tail: the ones whose first block is still there, in order; a page whose first block is gone starts at the next one it had, or joins the page above it
  const places: number[] = [];
  const kept: Start[] = [];
  if (starts.current.length) {
    const leaves = leavesOf(blocks);
    for (const start of starts.current) {
      const at = pageAt(leaves, previous, start.leaf);
      if (at > (places.at(-1) ?? -1) && at < tailFrom) {
        places.push(at);
        kept.push({ id: start.id, leaf: leafOf(blocks[at]) });
      }
    }
  }
  // the newest rows went and what is left does not fill the screen: the rows above it are mounted in the same commit, as a page. The runway would add them too, one step later,
  // and until then the chat is a line or two at the top of an empty screen
  const top = places[0] ?? tailFrom;
  const fill = blocks.length - size;
  if (joins && fill < top && top > blocks.length - blocksWithin(blocks, height, width, 1)) {
    places.unshift(fill);
    kept.unshift(startOf(blocks[fill]));
  }
  starts.current = kept;
  const from = places[0] ?? tailFrom;
  const last = mounted.current;
  const pages = places.map((at, i): Page => {
    const slice = blocks.slice(at, places[i + 1] ?? tailFrom);
    const old = last.pages.find((page) => page.key === kept[i].id);
    return old && sameBlocks(old.blocks, slice) ? old : { key: kept[i].id, blocks: slice };
  });
  const tailSlice = blocks.slice(tailFrom);
  const tail = sameBlocks(last.tail, tailSlice) ? last.tail : tailSlice;
  const unchanged = tail === last.tail && pages.length === last.pages.length && pages.every((page, i) => page === last.pages[i]);
  mounted.current = unchanged ? last : { shown: from === 0 && !pages.length ? blocks : blocks.slice(from), pages, tail };
  // read by the callbacks below, so that they stay the same function while the chat changes under them
  const latest = useRef({ blocks, from, floor, width, height });
  latest.current = { blocks, from, floor, width, height };
  const reveal = useCallback(() => {
    // a page more of what is held: about {@link PAGE_SCREENS} of estimated height, above the first block mounted
    const now = latest.current;
    if (now.from <= now.floor) return;
    const count = Math.min(now.from - now.floor, blocksWithin(now.blocks, now.height * PAGE_SCREENS, now.width, 1, now.from));
    starts.current = [startOf(now.blocks[now.from - count]), ...starts.current];
    // counted by the performance log (counts only), with the scrolls the chat asks for: a reveal grows the content above the reader
    perf.event('scroll-reveal');
    setRevealed((n) => n + 1);
  }, []);
  // the window opened up to a row above it (a find match, a quote): pages from that row's block down to the first block mounted, each about a page of estimated height, so that none
  // is bigger than the pages the runway adds and each can be dropped when it is far
  const revealRow = useCallback((key: string) => {
    const now = latest.current;
    const at = now.blocks.findIndex((block) => block.type === 'row' && block.row.key === key);
    if (at < now.floor || at >= now.from) return;
    const added: Start[] = [];
    for (let end = now.from; end > at; ) {
      const first = Math.max(at, end - blocksWithin(now.blocks, now.height * PAGE_SCREENS, now.width, 1, end));
      added.unshift(startOf(now.blocks[first]));
      end = first;
    }
    starts.current = [...added, ...starts.current];
    setRevealed((n) => n + 1);
  }, []);
  // the page a mounted row is in, by its key
  const pageOf = useCallback(
    (key: string) => mounted.current.pages.find((page) => page.blocks.some((b) => b.type === 'row' && b.row.key === key))?.key,
    [],
  );
  return {
    shown: mounted.current.shown,
    pages: mounted.current.pages,
    tail: mounted.current.tail,
    hidden: from,
    /** Of those, the ones that may be mounted now. */
    ready: Math.max(0, from - floor),
    heldRows: rowsIn(blocks, from),
    reveal,
    revealRow,
    pageOf,
    swaps: swaps.current,
  };
}
