// Copied from Orca (MIT, Copyright (c) 2026 Lovecast Inc.), adapted: a sparse checkout preset's name and folders, checked and cleaned.
export const SPARSE_NAME_MAX = 80;
export const SPARSE_DIRECTORIES_MAX = 200;

const ABSOLUTE = /^(?:[\\/]|[A-Za-z]:)/;

/**
 * Folders of the repository as git takes them, in the order given, each once. Null when one is not inside the repository
 * (absolute, `..`, or git's own folder) or is not a plain line of text.
 * @param {unknown} list
 * @returns {string[] | null}
 */
export function sparseDirectories(list) {
  if (!Array.isArray(list) || list.length > SPARSE_DIRECTORIES_MAX) return null;
  const out = new Set();
  for (const raw of list) {
    if (typeof raw !== 'string') return null;
    // an absolute path would look relative once its slashes are trimmed
    if (ABSOLUTE.test(raw.trim()) || /[\0\r\n]/.test(raw.trim())) return null;
    const entry = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (!entry) continue;
    if (entry.split('/').some((part) => part === '..' || part === '.' || part.toLowerCase() === '.git')) return null;
    out.add(entry);
  }
  return [...out];
}

/** The folders typed one per line. */
export const sparseLines = (/** @type {string} */ text) => text.split(/\r?\n/).filter((line) => line.trim());

/**
 * What is wrong with a preset about to be saved, in the words shown, or null.
 * @param {{ id?: string, name: string, directories: string[] }} draft
 * @param {readonly { id: string, name: string }[]} presets the project's others
 * @returns {string | null}
 */
export function sparsePresetProblem(draft, presets) {
  const name = draft.name.trim();
  if (!name) return 'Name is required.';
  if (name.length > SPARSE_NAME_MAX) return `Keep the name under ${SPARSE_NAME_MAX} characters.`;
  const taken = presets.find((p) => p.id !== draft.id && p.name.toLowerCase() === name.toLowerCase());
  if (taken) return `A preset named “${taken.name}” already exists.`;
  const directories = sparseDirectories(draft.directories);
  if (!directories) return 'Use folders inside the repository.';
  return directories.length ? null : 'Add at least one folder.';
}
