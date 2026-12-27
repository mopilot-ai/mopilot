// What a window reads at boot: the saved ui state's shape, the questions asked ahead, and the chat lists asked for early.
import type { AppState } from './state';
import type { SavedRunOn } from './newChatRunOn';
import { confirmList } from './sidebarSnapshot';
import { isAcpThread } from '../harness/types';
import { native } from '../lib/native';
import type { Prefs } from './types';
import { noteIgnored } from '../lib/ignored';
import { runtime } from './runtime';

/** This window's ui-state keys as persist() writes them; prefs is what older builds kept here. */
export type SavedUiState = Partial<
  Pick<
    AppState,
    | 'projects'
    | 'collapsedProjects'
    | 'sidebarOpen'
    | 'summaryOpen'
    | 'newChatCwd'
    | 'newChatProjectId'
    | 'newChatCloudEnv'
    | 'newChatRepositoryGroup'
    | 'codexBin'
    | 'claudeUsage'
  >
> & {
  prefs?: Partial<Prefs>;
  newChatRunOn?: SavedRunOn | null;
  claudeCache?: AppState['claude'];
  /** the sidebar's chats as the last run knew them (store/sidebarSnapshot.ts) */
  sidebarSnapshot?: unknown;
};
/** The saved projects, asked for at once; null when main cannot list them (the list is asked for again once boot is done). */
export async function readProjects() {
  try {
    return await native.projects.list();
  } catch (error) {
    noteIgnored('list the projects at startup', error);
    return null;
  }
}
/** The Claude Code chats are files on disk: listed now, not after the CLI's status check and model probe (detection lists again). */
export async function listClaudeChats() {
  try {
    await runtime().loadClaudeThreads();
  } catch (error) {
    noteIgnored('list the Claude Code chats at startup', error);
  }
}
/** Basic-tier chats are read by main's list: the saved ones are checked against it here, as the other harnesses' are by their loaders. */
export async function confirmAcpRows() {
  try {
    const rows = await native.acp.list();
    confirmList({ listed: rows.map((c) => c.id), owns: isAcpThread, complete: true });
  } catch (error) {
    noteIgnored('check the saved basic-tier chats against their list', error);
  }
}
/**
 * A question asked now whose answer is awaited later, in its turn: its error is thrown by that await, and an earlier
 * failure must not leave it unhandled.
 */
export function asked<T>(answer: Promise<T>): Promise<T> {
  void Promise.allSettled([answer]);
  return answer;
}
