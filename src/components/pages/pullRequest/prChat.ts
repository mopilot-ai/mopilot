// Starting a chat about a pull request or an issue from a page: in a local checkout of its repository when a project has one (matched by its git remotes), on the default harness, with the request sent as its first message (kept in the composer if main doesn't take it).
import { create } from 'zustand';
import { toast } from '../../../store/core';
import { currentCwdForNewChat } from '../../../store/projects';
import { navigate } from '../../../store/panes';
import { startDefaultChat } from '../../../store/actions';
import { sendOrDraft } from '../../../store/send';
import { errorText } from '../../../lib/ignored';
import { basename } from '../../../lib/paths';
import { checkoutOf } from './checkout';

/** The requests whose chat is still starting, for their buttons to show it. */
const useStarting = create<{ requests: string[] }>(() => ({ requests: [] }));

export const useChatStarting = (request: string) => useStarting((s) => s.requests.includes(request));

/** @param repo "owner/name" (or a bare name) */
export async function startRepoChat(repo: string, request: string): Promise<void> {
  // a second press while the first is still starting would make a second chat
  if (useStarting.getState().requests.includes(request)) return;
  useStarting.setState((s) => ({ requests: [...s.requests, request] }));
  try {
    const checkout = await checkoutOf(repo);
    const cwd = checkout?.path ?? currentCwdForNewChat();
    const id = await startDefaultChat(cwd, checkout?.id ?? null);
    if (!checkout || checkout.elsewhere) toast(`No project's Git remote is ${repo}. The chat started in ${basename(cwd)}.`);
    navigate({ name: 'thread', id });
    await sendOrDraft(id, request);
  } catch (e) {
    toast(errorText(e), 'error');
  } finally {
    useStarting.setState((s) => ({ requests: s.requests.filter((r) => r !== request) }));
  }
}
