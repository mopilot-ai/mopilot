// The Changes pane's source seam: where a folder's changes are read from and where its commit and discard go (this Mac's git, or a machine's Host), and what each source can honestly offer the pane.
import {
  commitTarget,
  compareTarget,
  listCommits,
  listRefs,
  type CommitInfo,
  type HistoryCommit,
  type HistoryRef,
} from '../../shared/gitHistory.mjs';
import { GIT_DIFF_FLAGS } from '../../shared/gitDiffFlags.mjs';
import { parseUnifiedDiff, type DiffFile } from './diff';
import { discardGitChanges, discardGitFile } from './gitDiscard';
import { machineFolderKey } from './machineFolder';
import { t } from './i18n';
import { native } from './native';
import { absPath } from './paths';
import { repositoryDiffFiles } from './repositoryChanges';

/** The scopes a source reads; the pane's Last Turn comes from the chat's own turns, not from a source. */
export type ChangesReadScope = 'uncommitted' | 'branch' | `commit:${string}` | `compare:${string}`;

/** The commits and branches a source lists for the pane's pickers. */
export type ChangesHistory = {
  commits(q: { skip: number; query: string }): Promise<{ commits: HistoryCommit[]; more: boolean }>;
  refs(): Promise<HistoryRef[]>;
};

/** What the pane says for a branch that shares no history with the current one, and for a commit that is gone. */
export const NO_SHARED_HISTORY = 'These branches share no history.';
export const COMMIT_MISSING = 'That commit is no longer in this repository.';

/** What a source answers for a folder. `cut` is a sentence the pane shows under the files (the source cut the patch); `conflicted` the paths (relative to the folder) git lists as unmerged (an older Host does not say: none); a `notice` is a sentence the pane shows in place of them. */
export type ChangesRead =
  | { kind: 'files'; root: string; files: DiffFile[]; cut?: string; conflicted: string[]; commit?: CommitInfo }
  /** the branch being compared with is no longer there */
  | { kind: 'gone' }
  | { kind: 'notRepo' }
  | { kind: 'notice'; text: string; hostId?: string };

/** A file a commit names, as the diff lists it. */
export type ChangesCommitFile = { path: string; oldPath?: string; isCopy?: boolean; isDeleted?: boolean };

/** What a commit or discard answers: git's own result on this Mac, the same shape from a Host (a refusal is words in `stderr`, with `refused`). */
export type ChangesWriteResult = { ok: boolean; stdout: string; stderr: string; refused?: true; warning?: string };

/** A control the source offers, or the reason it does not (written once, by the source, and shown where the control would be). */
export type Capability = { on: true } | { on: false; reason: string };

export type ChangesCapabilities = {
  /** the Last Turn scope (the chat's turn diff) */
  lastTurn: Capability;
  /** Open in the editor: needs a copy of the file on this Mac */
  openInEditor: Capability;
  /** Reveal in Finder: needs a copy of the file on this Mac */
  reveal: Capability;
  /** Attach as context: attaches the file's path on this Mac */
  attach: Capability;
  /** line and hunk comments, pull request review threads and the findings walk: they go by a folder on this Mac */
  comments: Capability;
  /** the one finish button (branch, push, pull, pull request, a message written for the user): this Mac's git and the chat's own provider; absent counts as off */
  finish?: Capability;
  /** picking a commit or a branch to compare with */
  history: Capability;
  /** reading again on a timer; off, the pane reads on open, on a turn change, on focus, on Refresh and after a write */
  poll: Capability;
};

export interface ChangesSource {
  /** which folder the pane shows: a read, write or answer made for another source's key is no longer wanted */
  key: string;
  /** appended to the questions the pane asks before a discard (" on box"), '' on this Mac */
  where: string;
  /** the key of the repository at `root` for what the pane remembers (Viewed marks, the commit draft): `root` on this Mac, the machine's id and `root` on a machine */
  keyOf(root: string): string;
  /** the path a file is copied or attached by */
  pathOf(file: string, root: string): string;
  /** reads `scope` fresh or from the cache; null when `live()` says the pane moved on while the source was reading */
  read(scope: ChangesReadScope, fresh: boolean, live: () => boolean): Promise<ChangesRead | null>;
  history: ChangesHistory;
  /** the files the chat's last turn changed (`turnIds`, newest first: the first turn that changed any), when the source reads them itself; absent: the pane takes them from the chat's own turns */
  readTurn?(turnIds: string[], live: () => boolean): Promise<ChangesRead | null>;
  /** commits every change (`files` null) or the named files, in the repository at `root` */
  commit(root: string, message: string, files: ChangesCommitFile[] | null): Promise<ChangesWriteResult>;
  /** discards the changes of `file` (relative to `root`), or all of them (`file` null) */
  discard(root: string, file: string | null): Promise<ChangesWriteResult>;
  /** the sentence a failed discard of `file` (null: all) says */
  discardFailure(file: string | null, result: ChangesWriteResult): string;
  capabilities: ChangesCapabilities;
}

const ON: Capability = { on: true };

/** One commit's change against its first parent, with its message. */
async function readCommit(root: string, run: (args: string[]) => ReturnType<typeof native.git.run>, sha: string): Promise<ChangesRead> {
  const found = await commitTarget(run, sha);
  if (!found) return { kind: 'notice', text: COMMIT_MISSING };
  const diff = await run(['diff', found.from, found.info.sha, ...GIT_DIFF_FLAGS, '--']);
  if (!diff.ok) throw new Error(diff.stderr || 'Could not read that commit');
  return { kind: 'files', root, files: parseUnifiedDiff(diff.stdout), conflicted: [], commit: found.info };
}

/** Throws why git read no repository in `cwd`, unless the folder is simply not one. */
async function sayGitProblem(cwd: string): Promise<void> {
  const problem = await native.git.problem(cwd);
  if (problem?.is === 'gone') throw new Error(t('This folder isn’t there any more'));
  if (problem?.is === 'failed') throw new Error(t('Git failed: {0}', [problem.why]));
}

/** This Mac's folder: its git, its files, every control. */
export function localChangesSource(cwd: string): ChangesSource {
  const rootOf = async () => (await native.git.info(cwd))?.root;
  const runner = (root: string) => (args: string[]) => native.git.run(root, ['--no-lazy-fetch', ...args]);
  const listed = async () => {
    const root = await rootOf();
    if (!root) {
      await sayGitProblem(cwd);
      throw new Error('This folder is not a git repository');
    }
    return runner(root);
  };
  return {
    key: cwd,
    where: '',
    keyOf: (root) => machineFolderKey('', root),
    pathOf: absPath,
    history: {
      commits: async (q) => listCommits(await listed(), q),
      refs: async () => (await listRefs(await listed())).refs,
    },
    read: async (scope, fresh, live) => {
      const root = await rootOf();
      if (!live()) return null;
      if (!root) {
        await sayGitProblem(cwd);
        return { kind: 'notRepo' };
      }
      if (scope.startsWith('commit:')) return readCommit(root, runner(root), scope.slice('commit:'.length));
      let from: string | undefined;
      if (scope.startsWith('compare:')) {
        const to = await compareTarget(runner(root), scope.slice('compare:'.length));
        if (to.gone) return { kind: 'gone' };
        if (!to.from) return { kind: 'notice', text: NO_SHARED_HISTORY };
        from = to.from;
      }
      const files = await repositoryDiffFiles(native.git, root, scope === 'uncommitted' ? scope : 'branch', fresh, from);
      // a conflict is what a commit would refuse on: the pane marks those files (the uncommitted scope is the one that commits)
      const status = scope === 'uncommitted' ? await native.git.status(root, fresh) : null;
      return { kind: 'files', root, files, conflicted: (status?.files ?? []).filter((f) => f.conflicted).map((f) => f.path) };
    },
    commit: (root, message, files) => native.git.commitFiles(root, message, files),
    discard: (root, file) => (file === null ? discardGitChanges(native.git, root) : discardGitFile(native.git, root, file)),
    discardFailure: (file, result) =>
      result.stderr.split('\n')[0] || (file === null ? 'Could not discard changes' : 'Could not discard file changes'),
    capabilities: { lastTurn: ON, openInEditor: ON, reveal: ON, attach: ON, comments: ON, poll: ON, finish: ON, history: ON },
  };
}
