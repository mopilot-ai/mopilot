// The window's side of the vocabulary and the cleanup: a dictation's words and hints, and swapping the raw words in a
// message box for the tidied ones.
import { get as getState } from '../../store/core';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { withTimeout } from '../../lib/localSpeech';
import { applyVocabulary, hintsFor } from '../../../shared/dictationWords.mjs';
import { CLEANUP_MS } from '../../../shared/dictationAfter.mjs';
import { limitedWords } from '../../../shared/snooze.mjs';
import { onMachineNow } from '../../lib/hostChats';

export const dictationHints = (folder?: string) => hintsFor(getState().prefs.dictationVocabulary, folder);

export const dictationWords = (text: string, folder?: string) => applyVocabulary(text, getState().prefs.dictationVocabulary, folder);

/** Replaces the raw words a surface just took with `next`; it does nothing once the person touched or sent them. */
export type Swap = (next: string) => void;

/** With "Clean up dictation" on, asks the chat's agent for a tidied copy and swaps it in; any failure keeps the words. */
export function cleanUp(threadId: string | null, text: string, swap: unknown) {
  const s = getState();
  // a new chat has no agent yet; a chat at its provider's limit would only be refused
  if (typeof swap !== 'function' || !threadId || !s.prefs.dictationCleanup || limitedWords(s.chatLimited?.[threadId], Date.now())) return;
  // a machine's chat has the same kind as this Mac's (acp:opencode): asking would send its words to this Mac's agent
  if (onMachineNow(threadId)) return;
  void withTimeout(native.speech.cleanup(threadId, text), CLEANUP_MS)
    .then((cleaned) => {
      if (typeof cleaned === 'string') (swap as Swap)(cleaned);
    })
    .catch(ignoring('clean up a dictation'));
}
