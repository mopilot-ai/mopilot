// Whether a commit made on a folder's default branch goes on a new branch: the last tick the user set for that folder, kept in localStorage.
const KEY = 'mopilot.newBranchChoice';
/** Folders remembered; the one ticked longest ago goes first. */
const MAX = 50;

let choices: Map<string, boolean> | null = null;

function load(): Map<string, boolean> {
  if (choices) return choices;
  choices = new Map();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(saved)) for (const [cwd, on] of saved) if (typeof cwd === 'string' && typeof on === 'boolean') choices.set(cwd, on);
  } catch (e) {
    // unreadable or blocked storage: every folder starts at its default
    console.warn('Could not read the new-branch choices', e);
  }
  return choices;
}

/** The user's last choice for this folder, or null when they made none. */
export const newBranchChoice = (cwd: string): boolean | null => load().get(cwd) ?? null;

export function rememberNewBranch(cwd: string, on: boolean) {
  const all = load();
  all.delete(cwd);
  all.set(cwd, on);
  if (all.size > MAX) all.delete(all.keys().next().value as string);
  try {
    localStorage.setItem(KEY, JSON.stringify([...all]));
  } catch (e) {
    // the choice still holds in this window
    console.warn('Could not save the new-branch choice', e);
  }
}

/** Test seam: forget the loaded copy so the next read reads storage again. */
export function resetNewBranchChoices() {
  choices = null;
}
