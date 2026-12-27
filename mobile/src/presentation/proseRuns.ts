// A reply's prose as the styled runs of one native text view (#4837): which top-level blocks can share one view (paragraphs, headings and lists of paragraphs), and the runs that draw them with the sizes, spacing and indents the React Native renderer uses.
import { typo, typoHeading } from '../typography';
import { codeSize, gapAfter, ITEM_GAP, markIndent, markOf, taskOf } from './replyLayout';

type Node = {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  children?: Node[];
};

/** One styled stretch: `t` its text, and as strings `fs` size, `lh` line height, `col` colour (#rrggbb), `b` `i` `c` `d` flags, `u` a link's URL, `ps` the space after its paragraph, `hi` and `fh` the indent of its lines and of the first one. */
export type ProseRun = {
  t: string;
  fs: string;
  lh: string;
  col: string;
  b?: '1';
  i?: '1';
  c?: '1';
  /** an inline code run's own size, as a string: a little under the text's, at the system text scale, as the React renderer sets it */
  cs?: string;
  d?: '1';
  u?: string;
  ps?: string;
  hi?: string;
  fh?: string;
  /** the paragraph's alignment: `c` centred, `r` right (left when absent): a table column's */
  al?: 'c' | 'r';
};

/** `mark` is the colour of a list's bullet or number (the React list draws it softer than the text); it is the ink where it is not given. */
export type ProseColors = { ink: string; link: string; mark?: string };

/** A line break inside a paragraph (U+2028): TextKit keeps it in the paragraph, as a "\n" would end it. */
export const LINE_BREAK = '\u2028';

/** Whether a list can be one run: each item opens with a paragraph (or holds nothing) and goes on with paragraphs and lists of the same kind. */
const plainList = (node: Node): boolean =>
  node.children!.every((item) =>
    item.children!.every((child, k) => child.type === 'paragraph' || (k > 0 && child.type === 'list' && plainList(child))),
  );

/** Whether a top-level block is drawn inside a native text run: paragraphs, headings and lists of paragraphs. The rest (code, tables, quotes, rules, raw html) keep their own views. */
export const inRun = (node: Node): boolean =>
  node.type === 'paragraph' || node.type === 'heading' || (node.type === 'list' && plainList(node));

/** The blocks in order, with each stretch of consecutive run blocks grouped: `{ run: [...] }`, and a block of its own as `{ block }`. */
export function groupRuns<T extends Node>(blocks: T[]): ({ run: T[] } | { block: T })[] {
  const out: ({ run: T[] } | { block: T })[] = [];
  for (const block of blocks) {
    const last = out.at(-1);
    if (inRun(block)) {
      if (last && 'run' in last) last.run.push(block);
      else out.push({ run: [block] });
    } else out.push({ block });
  }
  return out;
}

type Marks = { b?: '1'; i?: '1'; c?: '1'; d?: '1'; u?: string };
type Frame = { fs: string; lh: string; heavy: boolean; ps: string; cs: string; hi?: string; fh?: string };

/** The inline content of a paragraph or heading as runs, each carrying the paragraph's frame and the marks around it. */
function inline(nodes: Node[], marks: Marks, frame: Frame, colors: ProseColors, out: ProseRun[]) {
  for (const node of nodes) {
    const run = (t: string, extra: Marks = {}): ProseRun => {
      const m = { ...marks, ...extra };
      return {
        t,
        fs: frame.fs,
        lh: frame.lh,
        col: m.u ? colors.link : colors.ink,
        ...((m.b || frame.heavy) && { b: '1' as const }),
        ...(m.i && { i: '1' as const }),
        ...(m.c && { c: '1' as const, cs: frame.cs }),
        ...(m.d && { d: '1' as const }),
        ...(m.u && { u: m.u }),
        ps: frame.ps,
        ...(frame.hi && { hi: frame.hi }),
        ...(frame.fh && { fh: frame.fh }),
      };
    };
    // a line break inside a paragraph is a line separator, not a new paragraph: a new one would take the paragraph's spacing and first-line indent again
    if (node.type === 'text' || node.type === 'html') out.push(run(node.value!.replace(/\n/g, LINE_BREAK)));
    else if (node.type === 'break') out.push(run(LINE_BREAK));
    else if (node.type === 'inlineCode') out.push(run(node.value!, { c: '1' }));
    else if (node.type === 'strong') inline(node.children!, { ...marks, b: '1' }, frame, colors, out);
    else if (node.type === 'emphasis') inline(node.children!, { ...marks, i: '1' }, frame, colors, out);
    else if (node.type === 'delete') inline(node.children!, { ...marks, d: '1' }, frame, colors, out);
    else if (node.type === 'link') inline(node.children!, { ...marks, u: node.url! }, frame, colors, out);
    // an image reads as its description; anything else inline (a reference link, a deletion) as the text it holds
    else if (node.type === 'image' || node.type === 'imageReference') out.push(run(node.alt || ''));
    else inline(node.children!, marks, frame, colors, out);
  }
}

/** One paragraph's runs, closed by its line break (the last paragraph of a run has none), with `ps` the space after it; `lead` is a list item's mark. */
function paragraph(children: Node[], frame: Frame, colors: ProseColors, last: boolean, lead: ProseRun[] = []): ProseRun[] {
  const out = [...lead];
  inline(children, {}, frame, colors, out);
  if (!last) out.push(plainRun('\n', frame, colors.ink));
  return out;
}

/** A run with no mark of its own: a line break, or a list item's bullet or number. */
const plainRun = (t: string, frame: Frame, col: string): ProseRun => ({
  t,
  fs: frame.fs,
  lh: frame.lh,
  col,
  ps: frame.ps,
  ...(frame.hi && { hi: frame.hi }),
  ...(frame.fh && { fh: frame.fh }),
});

/** A list's items as paragraphs led by their mark ("•" or "3."), from `at` points in; a list inside an item starts where the item's text does. `gap` is the space after the list. */
function list(
  node: Node,
  at: number,
  base: { fs: number; lh: number; scale: number },
  colors: ProseColors,
  gap: number,
  last: boolean,
): ProseRun[] {
  const out: ProseRun[] = [];
  const items = node.children!;
  items.forEach((item, n) => {
    const task = taskOf(item);
    const mark = markOf(node, n, task?.ticked);
    const inset = at + markIndent(mark) * base.scale;
    const children = task?.children ?? item.children!;
    const lastItem = n === items.length - 1;
    const frame = (after: number, first: boolean): Frame => ({
      fs: String(base.fs),
      cs: String(codeSize(typo.reply.fontSize!) * base.scale),
      lh: String(base.lh),
      heavy: false,
      ps: String(after),
      hi: String(inset),
      // the first line holds the mark; a paragraph after it has none, so its first line stands where the item's text does
      fh: String(first ? at : inset),
    });
    const lead = (own: Frame) => plainRun(`${mark}\t`, own, colors.mark ?? colors.ink);
    // an item with nothing in it is its mark alone on a line, as the React renderer draws it (not left out, with the item after it taking its place)
    if (children.length === 0) {
      const own = frame(lastItem ? gap : ITEM_GAP, true);
      out.push(lead(own));
      if (!(lastItem && last)) out.push(plainRun('\n', own, colors.ink));
      return;
    }
    children.forEach((child, k) => {
      const closes = lastItem && k === children.length - 1;
      const after = closes ? gap : ITEM_GAP;
      if (child.type === 'list') {
        out.push(...list(child, inset, base, colors, after, closes && last));
        return;
      }
      const own = frame(after, k === 0);
      out.push(...paragraph(child.children!, own, colors, closes && last, k === 0 ? [lead(own)] : []));
    });
  });
  return out;
}

/**
 * The runs of consecutive run blocks (see `inRun`): body text at the reply's size and line height (`scale` is the system text scale, which
 * React Native applies to both), headings at their own, lists indented, blocks a gap apart. No run after the last block ends in a line break.
 */
export function proseRuns(blocks: Node[], colors: ProseColors, scale = 1): ProseRun[] {
  const body = { fs: typo.reply.fontSize! * scale, lh: typo.reply.lineHeight! * scale, scale };
  const out: ProseRun[] = [];
  blocks.forEach((block, n) => {
    const last = n === blocks.length - 1;
    if (block.type === 'list') {
      out.push(...list(block, 0, body, colors, gapAfter(block.type), last));
      return;
    }
    const heading = block.type === 'heading' ? typoHeading[block.depth!] : null;
    const frame: Frame = {
      fs: String((heading?.fontSize ?? typo.reply.fontSize!) * scale),
      cs: String(codeSize(heading?.fontSize ?? typo.reply.fontSize!) * scale),
      lh: String((heading?.lineHeight ?? typo.reply.lineHeight!) * scale),
      heavy: heading !== null,
      ps: String(gapAfter(block.type)),
    };
    out.push(...paragraph(block.children!, frame, colors, last));
  });
  return out;
}

/** A table cell's runs: the size the React cell draws, semibold in the header, aligned as its column says, no space after it. */
export function cellRuns(
  cell: Node,
  header: boolean,
  align: 'left' | 'right' | 'center' | null | undefined,
  colors: ProseColors,
  scale = 1,
): ProseRun[] {
  const { fontSize, lineHeight } = typo.subhead;
  const frame: Frame = {
    fs: String(fontSize! * scale),
    lh: String(lineHeight! * scale),
    cs: String(codeSize(fontSize!) * scale),
    heavy: header,
    ps: '0',
  };
  const out: ProseRun[] = [];
  inline(cell.children!, {}, frame, colors, out);
  const al = align === 'center' ? 'c' : align === 'right' ? 'r' : undefined;
  return al ? out.map((run) => ({ ...run, al })) : out;
}
