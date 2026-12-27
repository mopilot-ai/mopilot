// What the person has prepared for the next commit of each repository: its message, and the files left out of it. Kept beside the Changes pane, not in it: a finish run goes on while they look at another chat and takes what is ticked by then, and two panes on one repository show one draft.
import { create } from 'zustand';

/** The message, and the paths the user unticked (every other file, a new one too, goes in). */
type Draft = { message: string; left: ReadonlySet<string> };
const EMPTY: Draft = { message: '', left: new Set() };

export type CommitDraft = {
  message: string;
  setMessage: (message: string) => void;
  /** `message` was committed: the field is empty again, unless something else was typed meanwhile */
  used: (message: string) => void;
  /** as things stand when it is asked, also for a pane that is gone */
  included: (path: string) => boolean;
  /** some file was unticked (listed now or not): the commit names its files, never takes every change */
  anyLeft: () => boolean;
  toggle: (path: string) => void;
};

const useDrafts = create<Record<string, Draft>>(() => ({}));
const draftOf = (root: string) => useDrafts.getState()[root] ?? EMPTY;
const update = (root: string, change: (d: Draft) => Draft) => useDrafts.setState({ [root]: change(draftOf(root)) });

/** The commit draft of the repository at `root`, for as long as the window is open. */
export function useCommitDraft(root: string): CommitDraft {
  const { message } = useDrafts((all) => all[root] ?? EMPTY);
  return {
    message,
    setMessage: (next) => update(root, (d) => ({ ...d, message: next })),
    used: (done) => update(root, (d) => (d.message.trim() === done.trim() ? { ...d, message: '' } : d)),
    included: (path) => !draftOf(root).left.has(path),
    anyLeft: () => draftOf(root).left.size > 0,
    toggle: (path) =>
      update(root, (d) => {
        const left = new Set(d.left);
        if (!left.delete(path)) left.add(path);
        return { ...d, left };
      }),
  };
}

/** Forgets every draft, as a window just opened has none. */
export const resetCommitDrafts = () => useDrafts.setState({}, true);
