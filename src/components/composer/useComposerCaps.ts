// What the composer's chat can do: the window's copy of its capabilities, and main's own answer for a send made before that copy is read.
// Not read yet is no "no": a goal sent as the app started was refused as unavailable, a /plan or !command went to the agent as plain words.
import { useRef } from 'react';
import { composerGoalReason } from '../../harness/composerGoalMessage';
import { goalOff } from '../../session/harness/goalCommand';
import { useStore } from '../../store/core';
import { capsOf, useChatCaps, type Caps, type CapsHint } from '../../store/session/useCaps';
import { sayChanged } from './useBusyRelease';

/** A send whose way depends on what the chat can do: a goal, a typed /plan, a !command. */
const turnsOnCaps = (value: string, goal: boolean) => goal || /^\s*(?:\/plan\b|!)/.test(value);

export function useComposerCaps(threadId: string | null, hint?: CapsHint) {
  const { caps: chatCaps, loaded: capsLoaded } = useChatCaps(threadId, hint);
  // a temporary chat can't have a goal: the Goal entries are greyed with the reason (D-49)
  const sessionOff = useStore((s) => goalOff(threadId, s));
  const chat = useRef(threadId);
  chat.current = threadId;
  const asking = useRef(false);
  const ask = async (editor: { value: string } | null): Promise<Caps | null> => {
    if (asking.current) return null;
    asking.current = true;
    const box = editor?.value;
    // cannot reject: null when main has no answer either, which leaves the refusal of an unread capability
    const answer = await capsOf(threadId, hint);
    asking.current = false;
    if (chat.current !== threadId) return null;
    if (editor && editor.value !== box) return sayChanged(editor, box, true), null;
    return answer?.caps ?? chatCaps;
  };
  /**
   * What the chat can do, for a send of `value` from the box `editor`: a promise only while that is unread and the send turns on it.
   * Null ends the send: another one waits for the same answer, the box changed meanwhile (said), or it shows another chat now.
   */
  const capsToSend = (value: string, goal: boolean, editor: { value: string } | null): Caps | Promise<Caps | null> =>
    capsLoaded || !turnsOnCaps(value, goal) ? chatCaps : ask(editor);
  return { chatCaps, capsLoaded, goalOffWhy: capsLoaded ? composerGoalReason(chatCaps.goal, sessionOff) : sessionOff, capsToSend };
}
