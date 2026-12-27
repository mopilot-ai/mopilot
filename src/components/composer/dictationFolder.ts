// Which project a composer's dictation is for, so that project's own vocabulary holds.
import { get as getState } from '../../store/core';
import { newChatProject, projectForThread } from '../../store/projects';

/** The folder of the chat's project, else of the one a new chat is about to start in. */
export function dictationFolder(threadId: string | null): string | undefined {
  const s = getState();
  const thread = threadId ? s.threads[threadId] : undefined;
  const project = threadId ? thread && projectForThread(thread, s.savedProjects) : newChatProject(s);
  return project?.roots[0]?.path;
}
