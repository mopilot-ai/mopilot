// The sparse checkout preset picked for the next new worktree of a folder; none means all of the repository.
import { create } from 'zustand';
import { native } from '../lib/native';
import type { SparsePreset } from '../lib/native/env';

export const useSparseChoice = create<{ choice: (SparsePreset & { path: string }) | null }>(() => ({ choice: null }));

export const chooseSparse = (path: string, preset: SparsePreset | null) =>
  useSparseChoice.setState({ choice: preset ? { path, ...preset } : null });

/**
 * The preset picked for `path` as it is saved now (another window may have changed it), or null with none picked. One
 * deleted since throws and is unpicked, so a start never uses folders nobody keeps, nor silently checks out everything.
 */
export async function savedSparseChoice(path: string) {
  const { choice } = useSparseChoice.getState();
  if (choice?.path !== path) return null;
  const saved = (await native.env.sparsePresets(path)).find((p) => p.id === choice.id);
  if (saved) return saved;
  chooseSparse(path, null);
  throw new Error(`The sparse preset “${choice.name}” was deleted. Pick again.`);
}
