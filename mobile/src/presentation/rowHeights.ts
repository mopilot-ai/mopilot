// A block's height guessed from its words, with no measuring: what decides how many blocks the first commit of a chat mounts and how big each older page is.
import type { Block, KeyedRow } from './toolRuns';

/** One line of body text, its leading included. */
export const LINE = 23;
/** A line of code or of a table: smaller type, tighter lines. */
export const CODE_LINE = 18;
/** The gap the list puts between blocks. */
export const GAP = 8;
/** What a bubble adds around its words, its place in the list included. */
const BUBBLE = 48;
/** A run of steps, and a note. */
const STEP = 32;
/** A picture a message carries or a step shows. */
const PICTURE = 240;
/** Average width of one character of body text, in points. */
const CHAR = 8;
/** Space the list leaves at both sides of a row. */
const SIDES = 32;

/** The characters one line of body text holds in a list `width` points wide (never fewer than 16). */
const lineChars = (width: number) => Math.max(16, Math.floor((width - SIDES) / CHAR));

/** Height of a message's words: wrapped lines of prose, code lines inside fences and table rows counted as such. */
function wordsHeight(text: string, width: number): number {
  const chars = lineChars(width);
  let fenced = false;
  let height = 0;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      height += CODE_LINE;
    } else if (fenced || /^\s*\|/.test(line)) height += CODE_LINE + (fenced ? 0 : 12);
    else height += Math.max(1, Math.ceil(line.length / chars)) * LINE;
  }
  return height;
}

/** A row's height: a message from its words and pictures, anything else (a step, a notice) as one line. */
export function estimateRow(row: KeyedRow, width: number): number {
  const pictures = (row.pictures?.length ?? 0) + (row.images ?? 0);
  if (row.role === 'user' || row.role === 'liveUser' || row.role === 'assistant')
    return wordsHeight(row.text ?? '', width) + (row.role === 'assistant' ? 0 : BUBBLE) + pictures * PICTURE;
  return STEP + pictures * PICTURE;
}

/** A block's height: a run of steps is one line. */
export const estimateBlock = (block: Block, width: number): number => (block.type === 'run' ? STEP : estimateRow(block.row, width));

/** How many blocks that end at `end` (the end of `blocks` by default) and go up add up to `budget` points: at least `least`, at most all of them. */
export function blocksWithin(blocks: readonly Block[], budget: number, width: number, least = 1, end = blocks.length): number {
  let height = 0;
  let count = 0;
  while (count < end && (count < least || height < budget)) {
    height += estimateBlock(blocks[end - 1 - count], width) + GAP;
    count++;
  }
  return count;
}
