// Which message a quote was taken from, by the blocks' own words: rows the phone holds but has not mounted can be named, so the jump mounts them first.
import { findQuoted } from '../../../shared/quotedReply.mjs';
import type { Block } from './toolRuns';

/** A said message with the index of the block that holds it. */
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
