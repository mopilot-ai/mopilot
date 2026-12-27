// A mopilot://chat/<id> link waiting in this window (main sends it as the `open-chat-link` command, electron/platform/chatLinks.cjs): it shows the chat it names, or says that none matches. It never sends, runs or drafts anything.
import { codexApi } from '../harness/adapters/codexApi';
import { isCodexThread } from '../harness/types';
import { chatRoute } from '../lib/botChatRoute';
import { noteIgnored } from '../lib/ignored';
import { get, toast } from '../store/core';
import { navigate } from '../store/panes';
import { lists, listsSettled } from '../store/sidebarSnapshot';
import { sameView, viewToken } from '../store/split';
import { openNeededChat } from './openNeededChat';

/** How long a link waits for the chat lists: a link can start the app, and then comes before any list was read. */
export const LISTS_WAIT_MS = 15_000;

/** Resolves once every chat list of this launch has answered, or after `ms`. */
function listsRead(ms: number): Promise<void> {
  if (listsSettled()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const off = lists.subscribe(() => listsSettled() && done());
    const timer = setTimeout(done, ms);
  });
}

/** Whether Codex has the chat: it lists its chats a page at a time, so an older one is in no list yet. */
async function codexHas(id: string): Promise<boolean> {
  if (!isCodexThread(id)) return false;
  try {
    return !!(await codexApi.threadRead(id)).thread;
  } catch (error) {
    noteIgnored('look for the chat a link names', error);
    return false;
  }
}

let newest = 0;

export async function openChatLink(arg: unknown, wait = LISTS_WAIT_MS): Promise<void> {
  if (typeof arg !== 'string' || !arg) return;
  const mine = ++newest;
  const asked = viewToken(get());
  // another link was opened, or the person went on to something else meanwhile: this one is let go
  const stays = () => mine === newest && sameView(viewToken(get()), asked);
  if (await openNeededChat(arg)) return;
  await listsRead(wait);
  if (!stays() || (await openNeededChat(arg))) return;
  const older = await codexHas(arg);
  if (!stays()) return;
  if (older) return navigate(chatRoute(arg));
  // a chat nothing here has (deleted, another computer's, an id made up) opens nothing
  toast('No chat matches that link', 'error');
}
