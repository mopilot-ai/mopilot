// "Start in new chat" and "Start in new worktree" from the Issues page: the new-chat page with the issue picked, in a project that can start from it (a GitHub issue's own checkout; any git repository for a tracker's, so the pick shows above the composer and can be dropped), so its text travels as the picker's does (quoted, with the user's own first message). Answers why not, in words for the page.
import { useStore, set } from '../../../store/core';
import { newChatProject } from '../../../store/projects';
import { selectLocalProject } from '../../../store/localProjectDraft';
import { navigate } from '../../../store/panes';
import { native } from '../../../lib/native';
import { errorText, ignoring } from '../../../lib/ignored';
import { hasRemote } from '../pullRequest/checkout';
import { basename } from '../../../lib/paths';
import type { IssueRow, IssueSource } from '../../../lib/native/codePages';
import { useIssues } from './state';

const git = (path: string, args: string[]) => native.git.run(path, args);

/** Whether a project folder can start from `row`: one of its remotes is the issue's repository, or (a tracker) it is a git repository. */
async function canStart(source: IssueSource, row: IssueRow, path: string) {
  if (source !== 'github') return (await git(path, ['rev-parse', '--is-inside-work-tree'])).ok;
  return !!row.repo && hasRemote(path, row.repo);
}

/** Why `path` can't start this issue, else null. Asked before a picked folder is saved as a project. */
export async function folderProblem(source: IssueSource, row: IssueRow, path: string): Promise<string | null> {
  if (await canStart(source, row, path).catch(ignoring('read the folder picked for an issue'))) return null;
  return source === 'github' ? `${basename(path)} isn’t a checkout of ${row.repo}.` : `${basename(path)} isn’t a Git repository.`;
}

async function projectFor(source: IssueSource, row: IssueRow) {
  const candidates = new Set([newChatProject(), ...useStore.getState().savedProjects]);
  for (const project of candidates)
    for (const { path } of project?.roots ?? []) if (await canStart(source, row, path)) return { id: project!.id, path };
  return null;
}

export interface Refusal {
  why: string;
  /** adding the right folder is the way out */
  needsFolder?: boolean;
}

/** `worktree`: the new chat's own Worktree switch is on, so it works on a branch of its own as any worktree chat does (a Linear issue's suggested branch, else the app's own naming). */
export async function startFromIssue(source: IssueSource, row: IssueRow, worktree = false): Promise<Refusal | null> {
  // the page left, or another issue opened, meanwhile: this start no longer takes the window
  const still = () => useStore.getState().route.name === 'issues' && useIssues.getState().selected?.row.url === row.url;
  try {
    const project = await projectFor(source, row);
    if (!still()) return null;
    if (!project) {
      const why =
        source === 'github' ? `Add a project with a checkout of ${row.repo} first.` : 'Add a project that is a git repository first.';
      return { why, needsFolder: true };
    }
    // main reads it as the branch picker would: the folder's origin must be its repository, a tracker connected
    const found = await native.git.startSource(project.path, row.url);
    if (!still()) return null;
    if (!found.ok) return { why: found.error };
    const picked =
      'kind' in found && found.kind === 'linear'
        ? { linear: { key: found.key, title: found.title, branch: found.branch } }
        : 'kind' in found && found.kind === 'jira'
          ? { jira: { url: found.url, key: found.key, title: found.title } }
          : 'kind' in found && found.kind === 'issue'
            ? { issue: { number: found.number, title: found.title } }
            : null;
    if (!picked) return { why: 'That is a pull request now. Open it from Code Review.' };
    selectLocalProject(project.id);
    set({
      newChatHost: null,
      newChatCloudEnv: null,
      newChatWorkspace: null,
      newChatWorktree: worktree ? true : null,
      newChatBranch: { path: project.path, branch: null, ...picked },
    });
    navigate({ name: 'home' });
    return null;
  } catch (e) {
    return { why: errorText(e) };
  }
}
