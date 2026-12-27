// What a chat's list shows: the Mac's rows, or before they come the rows it last showed, drawn alike (the same blocks, the same figures of what it changed) so the Mac's answer adds nothing under the reader.
import { useMemo } from 'react';
import { cachedBlocks } from '../presentation/cachedBlocks';
import { waitingForRecord } from '../presentation/sentMessages';
import { withPendingRows } from '../presentation/thread';
import type { SavedChanges } from '../presentation/threadCache';
import { fold, type KeyedRow } from '../presentation/toolRuns';
import { lastTurn } from '../presentation/workingLine';
import type { PagedChatCache } from './pageCache';
import { useChatRows } from './useChatRows';

/** `rows`: the Mac's rows (none until they come, `loaded` false); `counts`: the Mac's read of the lines changed. */
export function useShownRows(o: {
  rows: KeyedRow[];
  loaded: boolean;
  running: boolean;
  historyKey: string | undefined;
  rowCache: PagedChatCache | null | undefined;
  counts: SavedChanges | null | undefined;
  linked: Parameters<typeof waitingForRecord>[0];
  pending: Parameters<typeof waitingForRecord>[2];
  /** `running` is the Mac's current word (the chat is read, not only shown from a view held over a dropped link). */
  live?: boolean;
  /** The Mac cannot be asked now (offline, the read lost, the chat gone): a saved turn state is no news either. */
  away?: boolean;
}) {
  const { rows, loaded, running, live = loaded, away = false } = o;
  const view = useMemo(() => fold(rows, { running }), [rows, running]);
  const { rows: saved, changes, working } = useChatRows(o.historyKey, o.rowCache, loaded ? view : null, o.counts, running, live);
  const shown = loaded ? rows : saved;
  const turn = useMemo(() => lastTurn(shown), [shown]);
  const waiting = waitingForRecord(o.linked, shown, o.pending);
  // the rows as they are drawn: a message on its way to the computer has its place among them
  const drawn = waiting.length ? withPendingRows(shown, waiting) : shown;
  const blocks = loaded ? (drawn === rows ? view.blocks : fold(drawn, { running }).blocks) : cachedBlocks(drawn);
  // before the Mac answers, the turn the saved rows were left in is still under way; its answer then says which line it is (and with no answer to wait for, the rows are not claimed to be running)
  const turnRunning = live ? running : !!working && saved.length > 0 && !away;
  return { saved, shown, drawn, changes, turn, waiting, blocks, turnRunning };
}
