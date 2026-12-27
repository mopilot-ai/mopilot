// The rows a chat last showed (its cache, or the saved older rows) as blocks of the same transcript list the Mac's rows fill, so that the rows both have keep their views when the Mac answers.
import { fold, type Block, type KeyedRow } from './toolRuns';

const RUN = 'run:';
/** A run the phone kept as its line only: what its steps were is on the computer. */
export const isKeptRun = (steps: readonly KeyedRow[]) => steps[0].key.startsWith(RUN);
/** The key a run's line is kept under: the one the live transcript knows the run by, marked. */
export const keptRunKey = (key: string) => `${RUN}${key}`;

/**
 * The saved rows folded as the live ones are, each block under the key the live transcript knows it by. A saved run (kept as its line, under
 * the key of its first step) is a run block of one step that says the line, the same component the live run is, so that it is not mounted again either.
 */
export function cachedBlocks(rows: readonly KeyedRow[]): Block[] {
  const blocks: Block[] = [];
  let from = 0;
  const upTo = (end: number) => {
    if (end > from) blocks.push(...fold(rows.slice(from, end), { running: false }).blocks);
  };
  for (const [i, row] of rows.entries()) {
    if (row.role !== 'step' || !isKeptRun([row])) continue;
    upTo(i);
    blocks.push({ type: 'run', key: row.key.slice(RUN.length), steps: [row], running: false });
    from = i + 1;
  }
  upTo(rows.length);
  return blocks;
}
