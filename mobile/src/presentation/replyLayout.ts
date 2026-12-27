// The spaces, indents and code sizes of a reply, shared by every renderer of it (React text, the native prose run, the native reply), so none of them moves the text of another.

/** Between blocks, in points; between a heading and what it heads; between the items of a list (Claude for iOS: 14 between paragraphs, 6 under a heading). */
export const BLOCK_GAP = 14;
export const HEADING_GAP = 6;
export const ITEM_GAP = 6;

/** The space after a block of a reply. */
export const gapAfter = (type: string): number => (type === 'heading' ? HEADING_GAP : BLOCK_GAP);

/** Inline code beside text of `size`: two points smaller, where the monospaced face stands as tall as the text's. */
export const codeSize = (size: number): number => size - 2;

/** What this file reads of a Markdown node; every renderer's own node type has it. */
type ListNode = { type: string; value?: string; ordered?: boolean | null; start?: number | null; children?: ListNode[] };

export const BULLET = '•';
/** A task's box, open and ticked; the selector keeps the second a glyph of the text, not an emoji. */
const OPEN_BOX = '☐';
const TICKED_BOX = '☑\uFE0E';

const TASK = /^\[([ xX])\]\s+/;
/** A task ("- [x] done"): whether it is ticked, and the item's blocks without the brackets, which the parser leaves in the text; null for any other item. */
export function taskOf<T extends ListNode>(item: T): { ticked: boolean; children: NonNullable<T['children']> } | null {
  const [first, ...others] = item.children ?? [];
  const [lead, ...rest] = first?.type === 'paragraph' ? (first.children ?? []) : [];
  const box = lead?.type === 'text' ? TASK.exec(lead.value!) : null;
  if (!box) return null;
  const words = { ...lead, value: lead.value!.slice(box[0].length) };
  return { ticked: box[1] !== ' ', children: [{ ...first, children: [words, ...rest] }, ...others] as NonNullable<T['children']> };
}

/** What stands before an item: its number, a task's box, else a bullet. */
export function markOf(list: ListNode, index: number, ticked?: boolean): string {
  if (ticked !== undefined) return ticked ? TICKED_BOX : OPEN_BOX;
  return list.ordered ? `${list.start! + index}.` : BULLET;
}

/** How far an item's text stands from where its mark begins, in points at the default text size. It is the item's own (a number's by its digits), so a tenth item that arrives moves none of the nine above it. */
export function markIndent(mark: string): number {
  if (mark === BULLET) return 20;
  if (mark === OPEN_BOX || mark === TICKED_BOX) return 26;
  return 13 + 11 * (mark.length - 1);
}
