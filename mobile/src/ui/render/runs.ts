// Which blocks of a reply share one native text view: consecutive blocks the screen says fit, in order; the others stand alone.
import type { RootContent } from 'mdast';

/** A stretch of blocks for one view (`run`), or a block of its own; `at` is the place of its first block in the reply. */
export type RunGroup = { at: number; run: RootContent[]; block?: undefined } | { at: number; run?: undefined; block: RootContent };

/** Inline content a native run can write: formulas and footnote numbers are drawn by React only. */
const DRAWN_BY_REACT = new Set(['inlineMath', 'footnoteReference']);

type Walk = { type: string; checked?: boolean | null; children?: Walk[] };
/** Whether nothing inside `node` needs React: no formula, footnote number or task checkbox. */
export const plainProse = (node: Walk): boolean =>
  !DRAWN_BY_REACT.has(node.type) && node.checked == null && (node.children ?? []).every(plainProse);

export function groupRuns(blocks: readonly RootContent[], fits: (node: RootContent) => boolean): RunGroup[] {
  const out: RunGroup[] = [];
  blocks.forEach((block, at) => {
    const last = out.at(-1);
    if (!fits(block) || !plainProse(block as Walk)) out.push({ at, block });
    else if (last?.run) last.run.push(block);
    else out.push({ at, run: [block] });
  });
  return out;
}
