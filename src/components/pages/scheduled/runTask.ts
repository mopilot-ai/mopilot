// One start at a time per scheduled task, for every Run now button: a slow start (worktree, setup script) must not take a second press.
import { create } from 'zustand';

const useRunning = create<{ ids: string[] }>(() => ({ ids: [] }));

/** Whether a Run now of this task is still starting. */
export const useRunStarting = (id: string) => useRunning((s) => s.ids.includes(id));

/** Runs `start` unless this task is already starting; null when it was. */
export async function runTask<T>(id: string, start: () => Promise<T>): Promise<T | null> {
  if (useRunning.getState().ids.includes(id)) return null;
  useRunning.setState((s) => ({ ids: [...s.ids, id] }));
  try {
    return await start();
  } finally {
    useRunning.setState((s) => ({ ids: s.ids.filter((x) => x !== id) }));
  }
}
