// Per-word fade of streamed Markdown on the phone's v2 renderer: plain-text offsets of the parsed tree, which words of a text node still fade in, and how opaque each is.
import { fadeDelayMs } from '../../../../src/lib/textPacer';
import { dur } from '../ds';

/** One reveal step: its first new character sat at plain offset `at` and showed at `time` (ms, the clock's). */
export type Step = { at: number; time: number };

/**
 * A word fades in over this long, linear. Claude Desktop's `delta-fade` is 400 ms linear; the motion token `dur.slow` is the one
 * place the phone tunes it, so a later pass over the scale moves the fade with every other slow move.
 */
export const FADE_MS = dur.slow;
const WORD = /(?:^\s+)?\S+\s*/g;
const SPACE = /\s/;

/** When the last word of the newest step is fully opaque: nothing needs a frame after this. */
export function fadeEnd(steps: readonly Step[]): number {
  const last = steps[steps.length - 1];
  return last ? last.time + fadeDelayMs(Infinity) + FADE_MS : 0;
}

/** Steps whose words are all opaque at `now` are dropped; the newest is always kept. */
export function liveSteps(steps: readonly Step[], now: number): Step[] {
  const cut = steps.findIndex((s) => now < s.time + fadeDelayMs(Infinity) + FADE_MS);
  return cut === -1 ? steps.slice(-1) : steps.slice(cut);
}

/** The start of the word that holds `at` (or the one before it when `at` sits in the spaces after a word), so words before it can be skipped. */
function wordStart(value: string, at: number): number {
  let i = Math.max(0, Math.min(at, value.length));
  while (i > 0 && SPACE.test(value[i - 1]!)) i--;
  while (i > 0 && !SPACE.test(value[i - 1]!)) i--;
  return i;
}

/**
 * The pieces of a text node whose first character is at plain offset `start`: each word of a step fades from its step's
 * moment, a few ms after the word before it. Adjacent opaque words join, so settled text is one piece. Text before the
 * first live step is opaque, and a word already past its fade stays opaque when a later step appends.
 */
export function splitFades(value: string, start: number, steps: readonly Step[], now: number): { text: string; alpha: number }[] {
  if (!steps.length || now >= fadeEnd(steps) || start + value.length <= steps[0]!.at) return [{ text: value, alpha: 1 }];
  const out: { text: string; alpha: number }[] = [];
  const push = (text: string, alpha: number) => {
    const prev = out[out.length - 1];
    if (prev && prev.alpha === 1 && alpha === 1) prev.text += text;
    else out.push({ text, alpha });
  };
  // words wholly before the first live step are opaque: they are not walked (a long paragraph costs only its live end)
  const skip = wordStart(value, steps[0]!.at - start);
  if (skip > 0) push(value.slice(0, skip), 1);
  // where each step starts in the value: the same for every word
  const cuts = steps.map((s) => s.at - start);
  const words = new RegExp(WORD);
  words.lastIndex = skip;
  for (let m = words.exec(value); m; m = words.exec(value)) {
    const limit = m.index + m[0].length;
    let from = m.index;
    // CJK and long words can cross reveal steps without whitespace. Split at those boundaries too, so their existing
    // prefix never hides the new suffix's fade.
    const inside = cuts.filter((cut) => cut > from && cut < limit);
    for (const to of [...inside, limit]) {
      const at = start + from;
      let step = -1;
      for (let i = 0; i < steps.length && steps[i]!.at <= at; i++) step = i;
      if (step === -1) push(value.slice(from, to), 1);
      else {
        const age = now - (steps[step]!.time + fadeDelayMs(at - steps[step]!.at));
        push(value.slice(from, to), Math.max(0, Math.min(1, age / FADE_MS)));
      }
      from = to;
    }
  }
  return out;
}

/** `color` (#rrggbb) at `alpha`; any other format is returned unchanged. */
export function withAlpha(color: string, alpha: number): string {
  if (alpha >= 1 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const n = parseInt(color.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha.toFixed(3)})`;
}

/** What a walk saw of one top-level block. */
export type BlockPlain = {
  /** the plain offset of the block's first character, and where it ends */
  start: number;
  end: number;
  /** each text node's plain offset from the block's start */
  rel: WeakMap<object, number>;
};
export type Plain = { blocks: BlockPlain[]; total: number };

type Walkable = { type: string; value?: string; children?: readonly Walkable[] };
type Measured = { length: number; rel: WeakMap<object, number> };
/** Per block node: a block kept from an earlier parse (a settled one) is not walked again. */
const measured = new WeakMap<object, Measured>();
/** How many nodes the walks have visited: a test reads it to see that a parse costs only its new blocks. */
export const walked = { nodes: 0 };

function measure(node: Walkable, rel: WeakMap<object, number>, at: number): number {
  walked.nodes++;
  if (node.type === 'text') {
    rel.set(node, at);
    return at + node.value!.length;
  }
  let end = at;
  for (const child of node.children ?? []) end = measure(child, rel, end);
  return end;
}

/**
 * Where every text node sits in the reply's plain text (the characters of its `text` nodes in document order, markup
 * ignored) and where each top-level block begins and ends. The tree has no source offsets; this count is what steps and
 * words are keyed on. A block is walked once: the growing tree keeps settled blocks' nodes, and their counts are reused.
 */
export function annotate(root: { children: readonly Walkable[] }): Plain {
  const blocks: BlockPlain[] = [];
  let total = 0;
  for (const node of root.children) {
    let found = measured.get(node);
    if (!found) {
      const rel = new WeakMap<object, number>();
      found = { length: measure(node, rel, 0), rel };
      measured.set(node, found);
    }
    blocks.push({ start: total, end: total + found.length, rel: found.rel });
    total += found.length;
  }
  return { blocks, total };
}
