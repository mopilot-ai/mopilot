// Where a row is in the list, by the blocks' own data: a recycled list mounts only the rows on screen, so a jump (Find, a quote) goes by index and never by measuring a node.
import { findQuoted } from '../../../shared/quotedReply.mjs';
import type { Block } from './toolRuns';

/** The index of the block that holds the row `key` (a run holds its steps), or -1 when no block does. */
export function blockIndexOf(blocks: readonly Block[], key: string): number {
  return blocks.findIndex((block) => (block.type === 'run' ? block.steps.some((step) => step.key === key) : block.row.key === key));
}

/** A said message with the index of the block that holds it: both come from the same pass over `blocks`, so one is never without the other. */
type Said = { key: string; text: string; role: 'you' | 'agent'; index: number };

/** The messages of the blocks from the oldest down, each with its own block index, as a quote reads them (steps and queued bubbles are not messages a quote can name). */
export function saidRows(blocks: readonly Block[]): Said[] {
  return blocks.flatMap((block, index): Said[] => {
    if (block.type === 'run' || block.row.optimistic) return [];
    const { key, role, text } = block.row;
    if (role === 'user' || role === 'liveUser') return [{ key, text: text ?? '', role: 'you', index }];
    return role === 'assistant' ? [{ key, text: text ?? '', role: 'agent', index }] : [];
  });
}

/** The newest message above `from` that holds `quote`, with the index of its block; null when no message above it does (it is not among the rows held). */
export function quoteTarget(blocks: readonly Block[], from: string, quote: string): { key: string; index: number } | null {
  const said = saidRows(blocks);
  const above = said.slice(
    0,
    Math.max(
      0,
      said.findIndex((row) => row.key === from),
    ),
  );
  const found = above[findQuoted(above, quote, ['Claude Code', 'Codex'])];
  return found ? { key: found.key, index: found.index } : null;
}
