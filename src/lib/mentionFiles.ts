// Which files the @ list offers and how a row reads: build output and dependency folders left out, 8 rows, name then parent folder.

/** Folders no one means to mention: ChatGPT's picker drops a path through any of these too. */
const IGNORED = new Set(['.git', '.hg', '.next', '.pnpm-store', '.svn', '.turbo', '.yarn', 'build', 'coverage', 'dist', 'node_modules']);
/** Rows of files the @ list shows (ChatGPT's popup holds 8). */
export const MENTION_FILE_ROWS = 8;
/** How many matches to ask for, so dropping ignored paths still leaves a full list. */
export const MENTION_FILE_QUERY = 40;

/** Whether a path (relative to the folder searched when it lies under `root`) passes through none of the ignored folders. */
export function mentionablePath(path: string, root?: string) {
  const rel = root && path.startsWith(`${root.replace(/\/+$/, '')}/`) ? path.slice(root.replace(/\/+$/, '').length + 1) : path;
  return !rel.split('/').some((segment) => IGNORED.has(segment));
}

/** The first rows of a result list that are worth mentioning. */
export function mentionFiles<T extends { path: string }>(files: readonly T[], root?: string): T[] {
  return files.filter((f) => mentionablePath(f.path, root)).slice(0, MENTION_FILE_ROWS);
}

/** The folder a path sits in, as the row's muted detail: nothing for a file at the top. */
export function parentFolder(path: string) {
  const trimmed = path.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash > 0 ? trimmed.slice(0, slash) : slash === 0 ? '/' : '';
}
