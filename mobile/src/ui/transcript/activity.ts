// What the activity group says about a run of steps (plan R4/R16, #4642): its one calm line and each step's icon; pure, so the words and the rules are tested without a screen.
import type { ToolCallItem, ToolKind } from '../items';

/** The longest a step's label runs in the collapsed line and the timeline before it is cut. */
const LABEL_MAX = 56;

/** The first line of a step's words on one line, cut with an ellipsis past `LABEL_MAX`. */
export function shortLabel(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > LABEL_MAX ? `${line.slice(0, LABEL_MAX - 1).trimEnd()}…` : line;
}

/** The SF Symbol and the text fallback of each kind of step, one icon per kind. */
export const STEP_ICON: Record<ToolKind, { name: string; glyph: string }> = {
  read: { name: 'doc.text', glyph: '▤' },
  search: { name: 'magnifyingglass', glyph: '⌕' },
  edit: { name: 'pencil', glyph: '✎' },
  run: { name: 'terminal', glyph: '›' },
  web: { name: 'globe', glyph: '◍' },
  other: { name: 'wrench.and.screwdriver', glyph: '◇' },
};

/** The literal command or path in a step's words ("Ran `npm test`" is "npm test"): the only part drawn in a monospaced face. */
export function literalOf(step: ToolCallItem): string | null {
  if (step.tool !== 'run' && step.tool !== 'read' && step.tool !== 'edit') return null;
  const match = /^(?:Ran|Read|Edited|Created|LS)\s+(.+)$/.exec(step.text.trim());
  return match ? match[1] : null;
}

/** More kinds than this in one run are counted as steps instead of listed, as the fold's own line does. */
const MOST_KINDS = 2;

/**
 * What a finished group says, in the catalog's words: one kind of step reads as what it did ("Read 3 files"), two kinds name each
 * ("Read 2 files, ran 1 command"), anything else counts the steps. A run with no steps of its own keeps the fold's line.
 */
export function summaryOf(
  steps: readonly ToolCallItem[],
  fallback: string,
  t: (key: string, options?: { count: number }) => string,
): string {
  if (!steps.length) return fallback;
  const counts = new Map<ToolKind, number>();
  for (const s of steps) counts.set(s.tool, (counts.get(s.tool) ?? 0) + 1);
  if (counts.has('other') || counts.size > MOST_KINDS) return t('chat.activity.steps', { count: steps.length });
  return [...counts]
    .map(([kind, count], i) => {
      const said = t(`chat.activity.did.${kind}`, { count });
      return i ? said[0].toLowerCase() + said.slice(1) : said;
    })
    .join(t('chat.activity.and'));
}

/** The step the line names: the last one still running, else the last one. */
export function currentStep(steps: readonly ToolCallItem[]): ToolCallItem | null {
  return steps.findLast((s) => s.state === 'running') ?? steps.at(-1) ?? null;
}

export type ActivityLine = { label: string; count: number; failed: boolean };

/** The collapsed line: a running group names its current step; a finished one reads as the run's summary (no time, as Claude's row). */
export function activityLine(steps: readonly ToolCallItem[], summary: string, running: boolean): ActivityLine {
  const current = currentStep(steps);
  return {
    label: running && current ? shortLabel(current.text) : summary,
    count: steps.length,
    failed: steps.some((s) => s.state === 'failed'),
  };
}
