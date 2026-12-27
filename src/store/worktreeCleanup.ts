// Settings → Git's worktree cleanup: the list, what each deletion would lose, the two confirms, and the run that deletes what was confirmed and nothing that changed since.
import { create } from 'zustand';
import { native } from '../lib/native';
import { errorText, ignoring, noteIgnored } from '../lib/ignored';
import { basename, dirname, isUnder } from '../lib/paths';
import type { CleanupLoss, CleanupOutcome, CleanupRow } from '../lib/native/git';
import { get, threadTitle, toast } from './core';
import { runWorktreeScript } from './worktreeScripts';
import { openChatFolders } from './openChatFolders';

export type ListedRow = CleanupRow & { bytes: number; truncated: boolean };

export type CleanupStep =
  /** "Delete these?", then "Local work will be lost" when any of them has something to lose */
  | { kind: 'confirm'; rows: CleanupRow[] }
  | { kind: 'lose'; rows: CleanupRow[] }
  /** worktrees kept because their cleanup script failed or couldn't be read (`code` null), which can be deleted without it */
  | { kind: 'scriptFailed'; rows: ScriptFailure[] };

export type ScriptFailure = { row: CleanupRow; code: number | null };

interface Cleanup {
  root: string;
  /** null while they are read */
  rows: ListedRow[] | null;
  error: string | null;
  selected: string[];
  step: CleanupStep | null;
  deleting: { at: number; total: number } | null;
}

export const useWorktreeCleanup = create<Cleanup>(() => ({
  root: '',
  rows: null,
  error: null,
  selected: [],
  step: null,
  deleting: null,
}));
const set = useWorktreeCleanup.setState;
const now = useWorktreeCleanup.getState;

/** The name a row goes by: its branch, else its folder under the root. */
export const worktreeName = (row: CleanupRow) => (row.branch && row.branch !== 'HEAD' ? row.branch : basename(dirname(row.path)));

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function lossText(loss: CleanupLoss) {
  switch (loss.kind) {
    case 'uncommitted':
      return many(loss.count, 'uncommitted file');
    case 'ignored': {
      const shown = loss.names.slice(0, 2).join(', ');
      return loss.count > 2 ? `${shown} +${loss.count - 2} ignored` : shown;
    }
    case 'detached':
      return `${many(loss.count, 'commit')} on no branch`;
    case 'operation':
      return 'Git operation in progress';
    case 'submodules':
      return 'Has submodules';
    case 'unreadable':
      return 'Git status unreadable';
    case 'repoMissing':
      return 'Repository missing';
  }
}

export const lossesText = (row: CleanupRow) => row.losses.map(lossText).join(' · ');

/** Why a row can't be deleted, naming a chat that works in it when this window knows one. */
export function blockerText(row: CleanupRow) {
  switch (row.blocker) {
    case 'foreign':
      return 'Not created by MoPilot';
    case 'locked':
      return 'Locked in git';
    case 'unknownChats':
      return 'Couldn’t check which chats use it';
    case 'inUse': {
      const { threads, claudeArchived } = get();
      const chat = Object.values(threads).find((t) => t.cwd && !claudeArchived[t.id] && isUnder(t.cwd, row.path));
      return chat ? `In use by “${threadTitle(chat)}”` : 'In use by a chat';
    }
    default:
      return null;
  }
}

let reads = 0;
/** When the list shown was asked for. */
let askedAt = 0;
/**
 * Read the worktrees under `root`; only the latest read is shown, and only rows that can still be deleted stay selected.
 * While a run is under way only the folder is noted: the run reads it when it ends.
 */
export async function loadCleanup(root: string) {
  const read = ++reads;
  const at = Date.now();
  set((s) => ({ root, rows: null, error: null, step: s.root === root ? s.step : null }));
  if (now().deleting) return;
  const r = await openChatFolders()
    .then((chats) => native.git.worktreeCleanupList(root, chats))
    .then(
      (rows) => ({ rows, error: null }),
      (e: unknown) => ({ rows: [] as ListedRow[], error: errorText(e) }),
    );
  if (read !== reads) return;
  set((s) => ({
    rows: r.rows,
    error: r.error,
    selected: s.selected.filter((p) => r.rows.some((row) => row.path === p && !row.blocker)),
  }));
  askedAt = at;
  await dropCleaned();
}

/** What a cleanup rule removed since the list was asked for leaves it: reading every worktree again would take a while. */
export const dropCleaned = () =>
  native.git
    .worktreeRemovals()
    .then(({ removals }) => {
      const gone = new Set(removals.filter((r) => r.at >= askedAt).map((r) => r.path));
      set((s) => ({ rows: s.rows && s.rows.filter((r) => !gone.has(r.path)), selected: s.selected.filter((p) => !gone.has(p)) }));
    })
    .catch(ignoring('take what the cleanup rules removed off the list'));

const readRow = async (root: string, path: string) => native.git.worktreeCleanupRead(root, path, await openChatFolders());

export const toggleRow = (path: string) =>
  set((s) => ({ selected: s.selected.includes(path) ? s.selected.filter((p) => p !== path) : [...s.selected, path] }));

/** Select every worktree that can be deleted with nothing lost. */
export const selectSafe = () => set((s) => ({ selected: (s.rows ?? []).filter((r) => !r.blocker && !r.losses.length).map((r) => r.path) }));

export const closeStep = () => set({ step: null });

/** From "Local work will be lost" back to the first question. */
export const backToConfirm = () => {
  const { step } = now();
  if (step?.kind === 'lose') set({ step: { kind: 'confirm', rows: step.rows } });
};

/** Ask about the selected worktrees, as each is now. */
export async function reviewSelected() {
  const { root, selected, deleting } = now();
  if (deleting || !selected.length) return;
  let rows: CleanupRow[];
  try {
    const chats = await openChatFolders();
    const read = await Promise.all(selected.map((p) => native.git.worktreeCleanupRead(root, p, chats)));
    rows = read.filter((r): r is CleanupRow => !!r && !r.blocker);
  } catch (e) {
    return toast(`Couldn't check the worktrees: ${errorText(e)}`, 'error');
  }
  if (rows.length < selected.length) {
    toast('Some worktrees changed. Review the list again.', 'info');
    return loadCleanup(root);
  }
  set({ step: { kind: 'confirm', rows } });
}

/** "Delete" in the first dialog: anything with something to lose takes a second, explicit one. */
export function confirmDelete() {
  const { step } = now();
  if (step?.kind !== 'confirm') return;
  if (step.rows.some((r) => r.losses.length)) set({ step: { kind: 'lose', rows: step.rows } });
  else void deleteRows(step.rows);
}

/** "Delete anyway": what would be lost, or a failed cleanup script, was shown and accepted. */
export function deleteAnyway() {
  const { step } = now();
  if (step?.kind === 'lose') void deleteRows(step.rows);
  else if (step?.kind === 'scriptFailed')
    void deleteRows(
      step.rows.map((r) => r.row),
      true,
    );
}

type Result = CleanupOutcome | ScriptFailure;

/**
 * One confirmed worktree: unchanged since it was shown (asked again after an approval question), then its cleanup script,
 * then the removal, which main refuses if anything the person wasn't shown would go with it.
 */
async function deleteRow(root: string, row: CleanupRow, skipScript: boolean): Promise<Result> {
  let found: Result | null = null;
  /** Whether it is still as shown; `found` says what to report when not. */
  const asShown = async () => {
    const fresh = await readRow(root, row.path);
    found = !fresh ? 'gone' : (fresh.blocker ?? (fresh.stamp === row.stamp ? null : 'changed'));
    return !found;
  };
  if (!(await asShown())) return found!;
  // a script needs its project; without one there is nothing to read it from
  if (!skipScript && row.repo && !row.losses.some((l) => l.kind === 'repoMissing')) {
    const run = await runWorktreeScript('cleanup', row.repo, row.path, null, { still: asShown });
    if (run.stopped) return found!;
    // what is there after the failure is what "Delete anyway" is asked about
    if (run.unread || run.failed !== null) return { code: run.failed, row: (await readRow(root, row.path)) ?? row };
  }
  return native.git.worktreeCleanupRemove(root, row.path, row.keys, await openChatFolders());
}

const REFUSED: Record<Exclude<CleanupOutcome, 'removed' | 'gone'>, (name: string) => string> = {
  changed: (name) => `${name} changed. Review it again.`,
  failed: (name) => `Couldn't delete ${name}.`,
  inUse: (name) => `${name} is in use by a chat now.`,
  foreign: (name) => `${name} wasn't created by MoPilot.`,
  locked: (name) => `${name} is locked in git.`,
  unknownChats: (name) => `Couldn't check which chats use ${name}.`,
};

/** Delete the confirmed worktrees one at a time; it goes on when the page is left. */
export async function deleteRows(rows: CleanupRow[], skipScript = false) {
  const { root, deleting } = now();
  if (deleting) return;
  set({ step: null, deleting: { at: 1, total: rows.length } });
  let removed = 0;
  const failedScripts: ScriptFailure[] = [];
  for (const [i, row] of rows.entries()) {
    set({ deleting: { at: i + 1, total: rows.length } });
    const result = await deleteRow(root, row, skipScript).catch((e): Result => {
      noteIgnored('delete a worktree', e);
      return 'failed';
    });
    if (typeof result !== 'string') failedScripts.push(result);
    else if (result === 'removed' || result === 'gone') removed++;
    else toast(REFUSED[result](worktreeName(row)), 'error');
  }
  if (removed) toast(`Deleted ${many(removed, 'worktree')}`);
  // another folder picked meanwhile: what failed in the old one is not asked about there
  const ask = failedScripts.length > 0 && now().root === root;
  set({ deleting: null, selected: [], step: ask ? { kind: 'scriptFailed', rows: failedScripts } : null });
  await loadCleanup(now().root);
}
