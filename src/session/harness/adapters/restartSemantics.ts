// How an opencode or Antigravity chat runs "edit an earlier message" and "branch from here": neither can rewind or fork, so an edit
// holds a restart (main starts a new session of the same harness from the turns before the message when the next one is sent,
// electron/session/switchRestart.cjs; the chat's pending switch shows it with an Undo) and a branch is a new chat that carries those turns.
import { ownTable } from '../../../../shared/ownTable.mjs';
import type { Semantic } from '../../../harness/adapter';
import type { SemanticHandler } from '../../../harness/adapters/semantics';
import { chatBasicHarness, chatKind } from '../../../store/chats';
import { get, toast } from '../../../store/core';
import { newChatWithSummary } from '../switch';
import { sessionOf, setSession } from '../../../store/session/useSession';
import { rememberChatProject } from '../../../store/projects';
import { replaceChatInView } from '../../../store/splitView';
import { chatProxy } from '../../../harness/adapters/proxy';
import { loadAcpThreads } from '../acp';
import { chatTurnIndex } from '../../../store/turnPages';

/** Hold a restart from before the turn `turnId`; false when that turn is not one the chat shows. */
export async function restartFromTurn(chatId: string, turnId: string): Promise<boolean> {
  const rt = get().runtime[chatId];
  const shown = rt?.turns.findIndex((t) => t.id === turnId) ?? -1;
  if (!rt || shown < 0) return false;
  // files come back only where the open session said it can restore them, which the chip then says
  const restore = sessionOf(chatId).acp?.rewind?.files === true;
  const restart = { keep: chatTurnIndex(rt, shown), ...(restore ? { restore } : {}) };
  await setSession(chatId, { pendingSwitch: { harness: chatKind(chatId), model: null, modelLabel: '', mode: 'auto', restart } });
  return true;
}

/** A new chat of the same harness that starts from the turns through `turnId`, as Fork chat from here keeps them (all of them when none is named): its id, or undefined when that turn is gone or the note failed. */
export async function branchFromTurn(chatId: string, turnId: string): Promise<string | undefined> {
  const rt = get().runtime[chatId];
  const shown = turnId ? (rt?.turns.findIndex((t) => t.id === turnId) ?? -1) : 0;
  const basic = chatBasicHarness(chatId);
  if (!rt || shown < 0 || !basic) return undefined;
  const keep = turnId ? chatTurnIndex(rt, shown) + 1 : null;
  // a session that forks there itself gives the new chat the real conversation; any other starts from a handoff note
  if (sessionOf(chatId).acp?.rewind) {
    const forked = await chatProxy.branchNative(chatId, keep);
    if ('error' in forked) {
      toast(`Couldn't branch: ${forked.error}`, 'error');
      return undefined;
    }
    if ('key' in forked) {
      // the new chat is filed in the project the old one is in
      const s = get();
      rememberChatProject(forked.key, s.threads[chatId]?.projectId ?? s.chatProject[chatId]);
      await loadAcpThreads();
      replaceChatInView(chatId, forked.key);
      toast('Branched');
      return forked.key;
    }
  }
  const id = await newChatWithSummary(chatId, { family: 'acp', basic }, keep ?? undefined);
  if (id) toast('Branched: it restarts from here');
  return id ?? undefined;
}

export const RESTART_HANDLERS: Partial<Record<Semantic, SemanticHandler>> = ownTable({
  rewind: ({ chatId, args }) => restartFromTurn(chatId, args),
  fork: ({ chatId, args }) => branchFromTurn(chatId, args),
});
