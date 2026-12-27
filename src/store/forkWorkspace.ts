// Fork entrypoints carry what a new chat keeps of its source: the repository, so deleted worktrees remain restorable, and the sidebar section.
import { recordValue } from '../../shared/recordProperties.mjs';
import { get, set } from './core';

/** Independent forks keep what they started from, even if the parent changes while the harness forks. */
export async function forkWithWorkspace(
  chatId: string,
  fork: () => string | undefined | Promise<string | undefined>,
): Promise<string | undefined> {
  const repo = recordValue(get().worktreeOf, chatId);
  const section = recordValue(get().chatSection, chatId);
  const id = await fork();
  if (id && repo) set((s) => (recordValue(s.worktreeOf, id) ? {} : { worktreeOf: { ...s.worktreeOf, [id]: repo } }));
  if (id && section) set((s) => (recordValue(s.chatSection, id) ? {} : { chatSection: { ...s.chatSection, [id]: section } }));
  return id;
}
