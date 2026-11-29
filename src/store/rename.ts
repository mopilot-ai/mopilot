// Renaming a chat, on the harness that lists it: a basic harness's (and a machine's) through main, a terminal chat's
// with its terminal, a switched chat's on its first segment, else the chat's own harness's rename.
import { refusalText, runSemantic } from './session/runSemantic';
import { handlerFor } from '../harness/adapters/semantics';
import { errorText } from '../lib/ignored';
import { ownerOf } from '../harness/ownership';
import { isAcpThread, isTerminalThread } from '../harness/types';
import { get, set, toast } from './core';
import { toastHostRefusal } from './hostRefusalToast';
import { runtime } from './runtime';

export async function renameThread(threadId: string, name: string) {
  if (isAcpThread(threadId)) {
    // the name is kept here either way; a machine that did not take it is said, and the chat shows the name this Mac keeps
    const refused = await runtime().acpRename(threadId, name);
    if (refused) await toastHostRefusal(refused.error, refused.hostId);
  } else if (isTerminalThread(threadId)) {
    // a chat started in a terminal: its name is the one main keeps with the terminal (no agent of its own names it)
    const renamed = await runtime()
      .renameTerminal(threadId, name)
      .then(
        (ok) => (ok ? null : 'That terminal chat is gone'),
        (e: unknown) => errorText(e),
      );
    if (renamed) return void toast(`Couldn't rename the chat: ${renamed}`, 'error');
  } else if (get().segments[threadId]?.length) {
    // a switched chat is listed under its first native session, the chat's own id: its name changes there,
    // on that harness (the current segment's harness knows no session by that id)
    const rename = await handlerFor(ownerOf(threadId), 'rename');
    await rename?.({ chatId: threadId, args: name });
  } else {
    const r = await runSemantic(threadId, 'rename', name);
    // a harness that refused keeps the chat's name: the title shows what it has
    if (r.ok !== true) return void toast(refusalText(r, 'rename'), 'error');
  }
  set((s) => ({ threads: { ...s.threads, [threadId]: { ...s.threads[threadId], name } } }));
}
