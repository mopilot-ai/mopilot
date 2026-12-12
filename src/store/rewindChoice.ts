// The rewind question (flag `chat.rewindKeepFiles`): one pending question at a time, answered by the dialog the window mounts (src/components/thread/RewindDialog.tsx), so a rewind that would restore files can offer Keep files as well as Restore files. It is asked only where a yes/no question was asked before: a rewind with no file to restore adds no click.
import { useSyncExternalStore } from 'react';
import { isEnabled } from '../lib/flags';
import { basename } from '../lib/paths';
import { toast } from './core';

/** What the question lists: the files a restore would change, how many more there are, and what is true of restoring them. */
export type RewindQuestion = {
  files: string[];
  more: number;
  /** the restore can be undone afterwards (a Codex chat's can; a Claude Code chat's can't) */
  undo: boolean;
  /** a second line: what else a restore does */
  note?: string;
};
export type RewindAnswer = 'cancel' | 'keep' | 'restore';

/** How many changed paths the question names before it says "and N more". */
export const LISTED = 8;

let pending: { q: RewindQuestion; done: (a: RewindAnswer) => void } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Ask; a second question while one is open cancels the first. */
export function askRewind(q: RewindQuestion): Promise<RewindAnswer> {
  pending?.done('cancel');
  return new Promise((resolve) => {
    const mine = {
      q,
      done: (a: RewindAnswer) => {
        if (pending === mine) {
          pending = null;
          emit();
        }
        resolve(a);
      },
    };
    pending = mine;
    emit();
  });
}

/** The user's choice (or Escape: cancel) for the open question. */
export const answerRewind = (a: RewindAnswer) => pending?.done(a);

/** The open question. */
export const pendingRewind = (): RewindQuestion | null => pending?.q ?? null;

/** The open question, for the dialog. */
export function usePendingRewind(): RewindQuestion | null {
  return useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), pendingRewind);
}

/** Whether two lists name the same files. */
const same = (a: string[], b: string[]) => a.length === b.length && a.every((f, i) => f === b[i]);

/**
 * Before a Claude Code edit-and-resend restores `paths`: with the flag on, the three-way question (Keep files rewinds the
 * conversation only), and a Restore re-reads the list through `read` (a rewind that can't go ahead counts as changed) and goes ahead
 * only when it is still the list that was shown; off, the yes/no one it always asked. No changed file: no question.
 * Claude Code keeps no undo for a restore, so the question does not offer one.
 */
export async function askEditRewind(
  paths: string[],
  read: () => Promise<{ canRewind: boolean; filesChanged?: string[] }>,
): Promise<{ go: boolean; keepFiles: boolean }> {
  if (!paths.length) return { go: true, keepFiles: false };
  const names = paths.map((f) => basename(f));
  if (!isEnabled('chat.rewindKeepFiles'))
    return { go: confirm(`Edit this message? These files go back to how they were before it:\n\n${names.join('\n')}`), keepFiles: false };
  const a = await askRewind({ files: names.slice(0, LISTED), more: Math.max(0, names.length - LISTED), undo: false });
  if (a !== 'restore') return { go: a === 'keep', keepFiles: a === 'keep' };
  const again = await read();
  if (
    again.canRewind &&
    same(
      (again.filesChanged ?? []).map((f) => basename(f)),
      names,
    )
  )
    return { go: true, keepFiles: false };
  toast('This chat changed. Try again.', 'error');
  return { go: false, keepFiles: false };
}
