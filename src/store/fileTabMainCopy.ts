// A file tab in a chat's worktree remembers the text it showed (its hash); once that worktree is gone (removed after a merge, by an archive, auto-delete or cleanup) the tab shows the same file in the folder the worktree was made from, when that copy holds the same text; any other missing file's tab closes.
import { identityKey } from '../../shared/identityKey.mjs';
import { hasDraft } from '../lib/fileDrafts';
import { noteIgnored } from '../lib/ignored';
import { native } from '../lib/native';
import { isAbsolutePath, joinPath, relPath, sameDirectory } from '../lib/paths';
import { get, set } from './core';
import { closePaneTab } from './panes';
import type { AppState, PaneTab } from './state';
import { unasked } from './unaskedPanes';

/**
 * How long a tab whose other copy already matches waits for its worktree folder to go: removing a checkout deletes its
 * files one by one and the folder last, so the shown file can be gone well before the folder (node_modules and all).
 */
export const REMOVAL_WAIT_MS = 120_000;

/**
 * Where `path`, inside the chat's worktree `folder`, is in `source`: the folder that worktree was made from (the chat's
 * worktreeOf, src/store/chatCreation.ts). The folder itself is `source`; a path outside it is null.
 */
export function mainCopyPath(path: string, folder: string, source: string): string | null {
  if (sameDirectory(path, folder)) return source;
  const rel = relPath(path, folder);
  // relPath leaves a path outside the folder as it was (and one it can't cut: /private/tmp against /tmp)
  return isAbsolutePath(rel) ? null : joinPath(source, rel);
}

/** A 53-bit hash of `text` with its length (cyrb53): enough to tell the text a tab showed from another. */
export function textHash(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${text.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/** What a file tab in its chat's worktree last showed: that worktree folder, the folder it was made from, the text's hash. */
type Copy = { chat: string; folder: string; source: string; hash: string };
/**
 * By tab id (one per chat and path, panes.ts openPaneTab): kept here rather than in the preview, which a hidden tab
 * unmounts, or the chat's thread, which an archive drops. Pane tabs live as long as this window, and so does this.
 */
const copies = new Map<string, Copy>();
/** Tabs found gone whose other copy matches while their worktree folder is still there: since when. */
const waiting = new Map<string, number>();
/** Tabs a fallback is being looked up for: the preview reports a gone file on every read until its tab changes. */
const pending = new Set<string>();

/** Forget every tab's record and wait (a test's fresh window). */
export function forgetFileTabCopies() {
  copies.clear();
  waiting.clear();
}

/** Where a file tab's record would point: a file inside its chat's worktree, or null for any other tab. */
export function tabWorktree(s: Pick<AppState, 'worktreeOf' | 'threads'>, tab: PaneTab | undefined) {
  const chat = tab?.kind === 'file' ? tab.ownerChat : undefined;
  if (!chat || !tab?.path) return null;
  const source = s.worktreeOf?.[chat];
  const folder = s.threads?.[chat]?.cwd;
  return source && folder && mainCopyPath(tab.path, folder, source) ? { chat, folder, source } : null;
}

/**
 * The file tab `id` showed `text`: a tab in its chat's worktree records what it showed, and any other tab forgets an
 * older record (it would match text the tab no longer shows). Records and waits of tabs no longer in the window go.
 */
export function noteFileShown(id: string, text: string) {
  waiting.delete(id);
  const s = get();
  const open = new Set(s.paneTabs.map((t) => t.id));
  for (const map of [copies, waiting]) for (const key of map.keys()) if (!open.has(key)) map.delete(key);
  copies.delete(id);
  const at = tabWorktree(
    s,
    s.paneTabs.find((t) => t.id === id),
  );
  if (at) copies.set(id, { ...at, hash: textHash(text) });
}

/** Close the tab, forgetting its record and wait. */
function close(id: string) {
  copies.delete(id);
  waiting.delete(id);
  unasked(() => closePaneTab(id));
}

/** What main says about the tab's worktree folder and its other copy, or null when it can't say. */
async function look(folder: string, main: string, hash: string) {
  try {
    const text = await native.fs.readText(main);
    return { same: text != null && textHash(text) === hash, folderThere: await native.fs.exists(folder) };
  } catch (error) {
    // the tab closes, as for any gone file
    noteIgnored("look for a gone file tab's copy in the main checkout", error);
    return null;
  }
}

/**
 * The file tab `id` shows a file that is gone. When its recorded worktree folder is gone too and the folder that
 * worktree was made from holds the same file with the text it last showed, the tab shows that file. While the folder
 * is still there and the copy matches, the worktree may be mid-removal: the tab keeps its last text, with the preview's
 * deleted note, and each later report looks again, up to REMOVAL_WAIT_MS. Otherwise it closes: a copy with other
 * text (main not pulled yet, or never merged) would show what the user didn't see.
 */
export async function fileTabGone(id: string, now = Date.now()) {
  if (pending.has(id)) return;
  const tab = get().paneTabs.find((t) => t.id === id);
  const path = tab?.kind === 'file' ? tab.path : undefined;
  const rec = path ? copies.get(id) : undefined;
  const main = path && rec ? mainCopyPath(path, rec.folder, rec.source) : null;
  if (!path || !rec || !main) return close(id);
  pending.add(id);
  try {
    const found = await look(rec.folder, main, rec.hash);
    const latest = get().paneTabs.find((t) => t.id === id);
    // the tab was closed or pointed at another file meanwhile: it is no longer the one found gone; an edit begun
    // meanwhile is kept by its path, so the tab stays with it (the preview reports no gone file while it lasts)
    if (!latest || latest.path !== path || hasDraft(path)) return;
    if (!found?.same) return close(id);
    if (found.folderThere) {
      const since = waiting.get(id) ?? now;
      if (now - since >= REMOVAL_WAIT_MS) return close(id);
      waiting.set(id, since);
      return;
    }
    copies.delete(id);
    waiting.delete(id);
    moveTab(latest, main, rec);
  } finally {
    pending.delete(id);
  }
}

/** Point `tab` at `main`, in place and in front as it was; its folder of its own in the worktree moves with it. */
function moveTab(tab: PaneTab, main: string, rec: Copy) {
  const next = identityKey('file', rec.chat, main);
  const cwd = tab.cwd ? (mainCopyPath(tab.cwd, rec.folder, rec.source) ?? tab.cwd) : undefined;
  const moved: PaneTab = { ...tab, id: next, path: main, ...(cwd ? { cwd } : {}) };
  set((st) => ({
    // a tab already showing that copy for this chat gives way: one tab per chat and file (panes.ts openPaneTab)
    paneTabs: st.paneTabs.filter((t) => t.id !== next).map((t) => (t.id === tab.id ? moved : t)),
    paneActive: st.paneActive === tab.id ? next : st.paneActive,
  }));
}
