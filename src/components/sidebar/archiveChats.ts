// A project's "Archive chats": asks once, archives each, and says how many went and why one did not.
import { archiveThread } from '../../store/actions';
import { toast, toastFailure } from '../../store/core';

// whole sentences, one for one chat and one for several, so each can be translated
export async function archiveChats(project: string, threads: readonly { id: string }[]): Promise<void> {
  const all = threads.length === 1 ? `Archive 1 chat in ${project}?` : `Archive all ${threads.length} chats in ${project}?`;
  if (!confirm(all)) return;
  let done = 0;
  try {
    for (const t of threads) {
      // cancelling a chat's family question stops here: the person said no
      if ((await archiveThread(t.id)) === false) break;
      done++;
    }
    if (done) toast(done === 1 ? 'Archived 1 chat' : `Archived ${done} chats`);
  } catch (error) {
    const stopped = done === 1 ? 'Archived 1 chat, then stopped' : `Archived ${done} chats, then stopped`;
    toastFailure(done ? stopped : "Couldn't archive the chats")(error);
  }
}
