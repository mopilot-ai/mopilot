// Renaming a chat, on the harness that lists it: a basic harness's (and a machine's) through main, a terminal chat's
// with its terminal, a switched chat's in every session behind it, else the chat's own harness's rename.
import { refusalText, runSemantic } from './session/runSemantic';
import { errorText } from '../lib/ignored';
import { native } from '../lib/native';
import { isAcpThread, isTerminalThread } from '../harness/types';
import { get, set, toast } from './core';
import { toastHostRefusal } from './hostRefusalToast';
import { runtime } from './runtime';

export async function renameThread(threadId: string, name: string) {
  if (get().segments[threadId]?.length) {
    // a switched chat's name is the chat's: main writes it into every session behind it, so each app that opens one
    // (Claude Code, Claude Desktop, Codex) shows it, and the sidebar lists it under the first one (#5929)
    // a session that did not take it (one gone from its harness) is said; one that took none keeps the chat's name
    const missed = await native.chats.rename(threadId, name).then(
      (r) => (r?.failed?.length ? { error: r.failed[0], kept: false } : null),
      (e: unknown) => ({ error: errorText(e), kept: true }),
    );
    if (missed) toast(`Couldn't rename the chat${missed.kept ? '' : ' everywhere'}: ${missed.error}`, 'error');
    if (missed?.kept) return;
  } else if (isAcpThread(threadId)) {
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
  } else {
    const r = await runSemantic(threadId, 'rename', name);
    // a harness that refused keeps the chat's name: the title shows what it has
    if (r.ok !== true) return void toast(refusalText(r, 'rename'), 'error');
  }
  set((s) => ({ threads: { ...s.threads, [threadId]: { ...s.threads[threadId], name } } }));
}
