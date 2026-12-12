// Which folders open chats work in, across the loaded chats and Codex's later pages: what retiring a worktree must leave alone.
import { codexApi } from '../harness/adapters/codexApi';
import { noteIgnored } from '../lib/ignored';
import type { Thread } from './types';
import { get } from './core';

/** Codex pages read past the sidebar's when retiring a worktree (100 chats each); more than this and nothing is pruned. */
const CHAT_PAGES_MAX = 200;

/**
 * Every open chat's folder: the loaded ones, and the Codex chats past the sidebar's loaded pages (the sidebar
 * reads Codex 100 chats at a time). Null when they can't all be listed.
 */
export async function openChatFolders(): Promise<string[] | null> {
  const { threads, threadsCursor } = get();
  const out = Object.values(threads).flatMap((t) => (t.cwd ? [t.cwd] : []));
  let cursor = threadsCursor;
  for (let page = 0; cursor; page++) {
    if (page === CHAT_PAGES_MAX) return null;
    try {
      const r = await codexApi.threadList({ limit: 100, cursor, sortKey: 'updated_at' });
      // a chat archived in MoPilot's meta is not open, even when Codex still lists it
      const { claudeArchived } = get();
      for (const t of r.data as Thread[]) if (t.cwd && !claudeArchived[t.id]) out.push(t.cwd);
      cursor = r.nextCursor;
    } catch (error) {
      noteIgnored('list the chats past the loaded pages before pruning worktrees', error);
      return null;
    }
  }
  return out;
}
