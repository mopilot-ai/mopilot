// The folders a Host offers for a new chat (machines.folders): where the list is, the roots it starts from, and the entries one level down.
import { bad, list, rec, str, type Owned } from './client';

export type FolderEntry = { name: string; path: string; git: boolean };
export type Folders = { path: string | null; roots: FolderEntry[]; entries: FolderEntry[]; more: boolean };

const entry = (raw: unknown): FolderEntry[] => {
  const r = rec(raw);
  const path = str(r?.path);
  return path ? [{ name: str(r?.name) ?? path, path, git: r?.git === true }] : [];
};

/** One folder's listing on machine `id` (its roots when `path` is null); a reply that is not one is refused. */
export const loadFolders = async (request: Owned, id: string, path: string | null) =>
  folderList(await request('machines.folders', path ? { id, path } : { id }), 'the folders on that machine');

/** One folder's listing on the Mac itself (its home folder when `path` is null), from a Mac that offers `folders.list`: the first by name of the folders whose names hold `query`, and how many there are. */
export async function loadMacFolders(request: Owned, path: string | null, query = ''): Promise<Folders & { total: number }> {
  const reply = await request('folders.list', { ...(path ? { path } : {}), ...(query ? { query } : {}) });
  const listed = folderList(reply, 'the folders on your Mac');
  const total = rec(reply)?.total;
  return { ...listed, total: typeof total === 'number' && total > listed.entries.length ? total : listed.entries.length };
}

function folderList(reply: unknown, what: string): Folders {
  const r = rec(reply);
  if (!r || !Array.isArray(r.entries)) return bad(what);
  return {
    path: str(r.path),
    // a root given as a plain path is named by its last part
    roots: list(r.roots).flatMap((x) =>
      typeof x === 'string' && x ? [{ name: x.split('/').filter(Boolean).at(-1) ?? x, path: x, git: false }] : entry(x),
    ),
    entries: r.entries.flatMap(entry),
    more: r.more === true,
  };
}

/** The folder chip's word: the folder's last part, or what to do when none is picked yet. */
export const folderChip = (folder: string | null) => (folder ? (folder.split('/').filter(Boolean).at(-1) ?? folder) : 'Choose a folder');
