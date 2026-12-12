// Starting a chat about a pull request or an issue from a page: in a local checkout of its repository when a project has one, on the default harness, with the request sent as its first message (kept in the composer if main doesn't take it).
import { useStore, toast } from '../../../store/core';
import { currentCwdForNewChat } from '../../../store/projects';
import { navigate } from '../../../store/panes';
import { startDefaultChat } from '../../../store/actions';
import { sendOrDraft } from '../../../store/send';
import { errorText } from '../../../lib/ignored';
import { basename } from '../../../lib/paths';

export async function startRepoChat(repoName: string, request: string): Promise<void> {
  const name = repoName.toLowerCase();
  const project = useStore.getState().savedProjects.find((p) => p.roots.some((r) => basename(r.path).toLowerCase() === name)) ?? null;
  try {
    const id = await startDefaultChat(project?.roots[0].path ?? currentCwdForNewChat(), project?.id ?? null);
    navigate({ name: 'thread', id });
    await sendOrDraft(id, request);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}
