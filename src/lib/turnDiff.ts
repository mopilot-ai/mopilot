// The files a turn changed (from its diff or file change items), a reader keeping them across renders, and the Changes scope.

import type { TurnState } from '../../shared/model/store';
import { fileChangeToDiff, parseUnifiedDiff, reuseDiffFiles, type DiffFile } from './diff';
import { mergeDiffFile } from './diffMerge';
import { isAbsolutePath, isUnder } from './paths';
import type { MovedChat } from './chatMeta';
import { turnFolder } from './turnFolder';

/**
 * The aggregate diff is authoritative; item patches are a fallback for older turns and folders without one. Only applied
 * edits count (an edit still awaiting approval is in progress), and with `cwd` only those inside the chat's folder (a
 * Claude plan file lives in app data).
 */
export function turnDiffFiles(turn: Pick<TurnState, 'diff' | 'items'>, cwd?: string | null): DiffFile[] {
  if (turn.diff !== undefined) return parseUnifiedDiff(turn.diff);
  const files = new Map<string, DiffFile>();
  for (const item of turn.items) {
    if (item.type !== 'fileChange' || item.status !== 'completed') continue;
    for (const change of item.changes) {
      if (!change.path || (cwd && !inFolder(change.path, cwd))) continue;
      const file = fileChangeToDiff(change);
      const previous = files.get(file.path);
      files.set(file.path, previous ? mergeDiffFile(previous, file) : file);
    }
  }
  return [...files.values()];
}

/** A relative path is the folder's unless it climbs out of it. */
function inFolder(path: string, cwd: string) {
  return isAbsolutePath(path) ? isUnder(path, cwd) : !/^\.\.(?:[\\/]|$)/.test(path);
}

/** What a turn leaves on disk now: nothing once its edits were undone. */
export function changedFiles(turn: Pick<TurnState, 'diff' | 'items' | 'undone'>, cwd?: string | null): DiffFile[] {
  return turn.undone ? [] : turnDiffFiles(turn, cwd);
}

/** One turn's files and the source they were read from: a poll or a streamed frame that leaves the source alone keeps them. */
type TurnFilesEntry = {
  diff?: string;
  undone: boolean;
  /** the folder it was read in */
  folder: string | null;
  /** The completed fileChange items an item-only turn reads (their own array, compared by item). */
  items: readonly TurnState['items'][number][];
  files: DiffFile[];
};

/**
 * A reader of a chat's turn files that keeps every turn's files across renders until its source changes. A turn from
 * before a move (`moved`) is read in the folder it ran in, and `from` hears the folder of the turn whose files are answered.
 */
export type TurnDiffReader = (
  turns: TurnState[],
  turnId?: string,
  cwd?: string | null,
  moved?: MovedChat,
  from?: (folder: string) => void,
) => DiffFile[];

const NO_FILES: DiffFile[] = [];

/** Whether two lists hold the same item objects (the store patches only the items that changed). */
const sameItems = (a: readonly TurnState['items'][number][], b: readonly TurnState['items'][number][]): boolean =>
  a.length === b.length && a.every((item, i) => item === b[i]);

/**
 * Reads the files a turn changed, per turn, keeping the files (and so their rendered syntax colors and any
 * selected lines) until that turn's source changes: an unrelated streamed item, a new turn object with the
 * same diff, or a poll of another scope must not re-parse and re-render the diff. A changed source keeps
 * each file that did not change (reuseDiffFiles), so only the edited file is drawn again.
 *
 * An explicit turn never falls back to an unrelated turn; without one, the latest turn still leaving changes is read.
 * The Changes pane keeps one reader for the pane's life.
 */
export function turnDiffReader(): TurnDiffReader {
  const entries = new Map<string, TurnFilesEntry>();
  const read = (turn: TurnState, folder: string | null): DiffFile[] => {
    const items = turn.diff === undefined ? turn.items.filter((item) => item.type === 'fileChange' && item.status === 'completed') : [];
    const previous = entries.get(turn.id);
    if (
      previous &&
      previous.diff === turn.diff &&
      previous.undone === !!turn.undone &&
      previous.folder === folder &&
      (turn.diff !== undefined || sameItems(previous.items, items))
    )
      return previous.files;
    const next = changedFiles(turn, folder);
    const files = previous ? reuseDiffFiles(previous.files, next) : next;
    entries.set(turn.id, { diff: turn.diff, undone: !!turn.undone, folder, items, files });
    return files;
  };
  return (turns, turnId, cwd, moved, from) => {
    const readIn = (turn: TurnState): DiffFile[] => {
      const folder = turnFolder(moved, turn, cwd ?? null);
      const files = read(turn, folder);
      if (files.length) from?.(folder!);
      return files;
    };
    const live = new Set(turns.map((turn) => turn.id));
    for (const id of entries.keys()) if (!live.has(id)) entries.delete(id);
    if (turnId) {
      const turn = turns.find((t) => t.id === turnId);
      return turn ? readIn(turn) : NO_FILES;
    }
    for (let i = turns.length - 1; i >= 0; i--) {
      const files = readIn(turns[i]);
      if (files.length) return files;
    }
    return NO_FILES;
  };
}

/** The ids of a chat's turns, newest first, or the one turn asked for. */
export const turnIdsOf = (turns: readonly { id: string }[] | undefined, asked?: string): string[] =>
  asked ? [asked] : (turns ?? []).map((t) => t.id).reverse();

export type ChangesScope = 'turn' | 'uncommitted' | 'branch';

/**
 * The scope a Changes pane opens with, like the official app: "last turn only" wins, then the scope
 * a caller asked for, then the user's last pick (Branch until they pick one).
 */
export function changesScope(
  panel: { scope?: string; turnId?: string },
  prefs: { changesScope?: ChangesScope; changesLastTurnOnly?: boolean } = {},
  inThread = true,
): ChangesScope {
  if (prefs.changesLastTurnOnly) return 'turn';
  if (panel.scope === 'turn' || panel.scope === 'uncommitted' || panel.scope === 'branch') return panel.scope;
  if (panel.turnId) return 'turn';
  const last = prefs.changesScope ?? 'branch';
  // a new chat has no turns: a remembered Last Turn falls back to Branch there
  return last === 'turn' && !inThread ? 'branch' : last;
}
